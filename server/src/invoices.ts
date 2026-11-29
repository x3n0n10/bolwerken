import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from './app.ts';
import type { AssetCache } from './assets.ts';
import { invoiceableItems } from './bol/api.ts';
import type { Snapshot } from './bol/types.ts';
import type { Config } from './config.ts';
import { findInvoiceByOrder, getSettings, transaction, type Db, type Settings } from './db.ts';
import { invoiceTotals, type Cents } from './money.ts';
import { fileStem, peekNextNumber, setNextValue } from './numbering.ts';
import { renderInvoiceHtml } from './render/template.ts';

export type InvoiceDeps = { config: Config; db: Db } & Pick<Services, 'renderer' | 'assets' | 'snapshots'>;

export class SnapshotExpiredError extends Error {}
export class NothingToInvoiceError extends Error {}
export class SettingsIncompleteError extends Error {}
export class InvoiceNotFoundError extends Error {}
export class NoShipmentsError extends Error {}
export class PdfTooLargeError extends Error {}
export class InvoiceFileExistsError extends Error {}
export class AlreadyInvoicedError extends Error {
  invoiceNumber: string;
  constructor(invoiceNumber: string) { super('already invoiced'); this.invoiceNumber = invoiceNumber; }
}

function snapshotOrThrow(deps: InvoiceDeps, id: string): Snapshot {
  const s = deps.snapshots.get(id);
  if (!s) throw new SnapshotExpiredError();
  return s;
}

export const invoiceFileName = (invoiceNumber: string): string => `${fileStem(invoiceNumber)}.pdf`;

// Stats first so an oversized PDF (maxBytes) is rejected without being read.
export async function readInvoicePdf({ config }: { config: Config }, invoiceNumber: string, maxBytes = Infinity): Promise<Buffer> {
  const path = join(config.invoicesDir, invoiceFileName(invoiceNumber));
  const st = await stat(path).catch((e) => { if (e?.code === 'ENOENT') return null; throw e; });
  if (!st) throw new InvoiceNotFoundError();
  if (st.size > maxBytes) throw new PdfTooLargeError();
  return readFile(path);
}

// The manual value only counts when bol gave no shipping cost.
const effectiveShipping = (s: Snapshot, manual: Cents | null): Cents | null => s.shippingCost ?? manual;

// `assets` overrides the cached font/logo, e.g. for unsaved settings in the sample preview.
export function renderPdf(deps: Pick<InvoiceDeps, 'config' | 'renderer' | 'assets'>, settings: Settings, snapshot: Snapshot, invoiceNumber: string, shippingCost: Cents | null, now: Date, preview: boolean, assets: Partial<ReturnType<AssetCache['get']>> = {}) {
  return deps.renderer.renderPdf(renderInvoiceHtml({
    snapshot, settings, ...deps.assets.get(), ...assets,
    invoiceNumber, invoiceDate: now, tz: deps.config.tz, shippingCost, preview,
  }));
}

export function previewPdf(deps: InvoiceDeps, snapshotId: string, manualShipping: Cents | null, now = new Date()): Promise<Buffer> {
  const snap = snapshotOrThrow(deps, snapshotId);
  const settings = getSettings(deps.db);
  const next = peekNextNumber(deps.db, settings.numberFormat, now, deps.config.tz);
  return renderPdf(deps, settings, snap, next.formatted, effectiveShipping(snap, manualShipping), now, true);
}

// Node is single-threaded but renders await; serialise so one process never races itself.
let lock: Promise<unknown> = Promise.resolve();
const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = lock.then(fn);
  lock = run.catch(() => {});
  return run;
};

export const confirmInvoice = (deps: InvoiceDeps, snapshotId: string, shippingCost: Cents | null, now = new Date()): Promise<{ invoiceNumber: string }> =>
  exclusive(() => confirm(deps, snapshotId, shippingCost, now));

async function confirm(deps: InvoiceDeps, snapshotId: string, manualShipping: Cents | null, now: Date) {
  const { db, config } = deps;
  const snap = snapshotOrThrow(deps, snapshotId);
  const shipping = effectiveShipping(snap, manualShipping);
  const items = invoiceableItems(snap);
  const existing = findInvoiceByOrder(db, snap.orderId);
  if (existing) throw new AlreadyInvoicedError(existing.invoice_number);
  if (items.length === 0) throw new NothingToInvoiceError();
  const settings = getSettings(db);
  if (![settings.companyName, settings.street, settings.postalCode, settings.city, settings.kvk, settings.btw].every((v) => v.trim()))
    throw new SettingsIncompleteError();
  const total = invoiceTotals(items, shipping).total;
  await mkdir(config.invoicesDir, { recursive: true });

  for (let attempt = 0; attempt < 3; attempt++) {
    const cand = peekNextNumber(db, settings.numberFormat, now, config.tz);
    const final = join(config.invoicesDir, invoiceFileName(cand.formatted));
    // e.g. 'F/0001' after 'F-0001' under an older format: refuse rather than inherit that PDF
    if (await stat(final).then(() => true, () => false)) throw new InvoiceFileExistsError(final);
    const pdf = await renderPdf(deps, settings, snap, cand.formatted, shipping, now, false);
    const tmp = join(config.invoicesDir, `.tmp-${randomUUID()}.pdf`);
    let committed = false;
    try {
      await writeFile(tmp, pdf);
      const won = transaction(db, () => {
        const again = findInvoiceByOrder(db, snap.orderId);
        if (again) throw new AlreadyInvoicedError(again.invoice_number);
        if (peekNextNumber(db, settings.numberFormat, now, config.tz).value !== cand.value) return false;
        setNextValue(db, cand.scope, cand.value + 1);
        const stamp = now.toISOString();
        const { lastInsertRowid } = db.prepare('INSERT INTO invoices (invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES (?,?,?,?,?)')
          .run(cand.formatted, snap.orderId, snap.customer.company || snap.customer.name, total, stamp);
        // plain INSERT, not upsert: a shipment already tied to another invoice must fail loudly
        const up = db.prepare("INSERT INTO bol_uploads (invoice_id, shipment_id, status, process_id, updated_at) VALUES (?,?,'none',NULL,?)");
        for (const sid of snap.shipmentIds) up.run(lastInsertRowid, sid, stamp);
        return true;
      });
      if (won) {
        committed = true;
        // COPYFILE_EXCL, not rename: never overwrite an existing file (hard links fail on some volumes)
        try { await copyFile(tmp, final, constants.COPYFILE_EXCL); } catch (e) {
          console.error(`invoice ${cand.formatted} is saved in the database but its PDF is still at ${tmp}`);
          throw e;
        }
        await unlink(tmp).catch(() => {});
        return { invoiceNumber: cand.formatted };
      }
    } finally {
      // after commit the temp file may be the only copy of the PDF: keep it
      if (!committed) await unlink(tmp).catch(() => {});
    }
  }
  throw new Error('invoice number conflict');
}
