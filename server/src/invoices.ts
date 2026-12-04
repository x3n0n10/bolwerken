import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from './app.ts';
import type { AssetCache } from './assets.ts';
import { invoiceableItems, type PlatformId, type Snapshot } from './orders.ts';
import type { Config } from './config.ts';
import { findInvoiceByOrder, getSettings, transaction, type Db, type Settings } from './db.ts';
import { invoiceTotals } from './money.ts';
import { localDate } from './format.ts';
import { countsPerDay, fileStem, formatInvoiceNumber } from './numbering.ts';
import { orderSequence, sequenceAt, upsertOrders } from './orderIndex.ts';
import { platformOf, type Platform } from './platforms.ts';
import { renderInvoiceHtml } from './render/template.ts';

export type InvoiceDeps = { config: Config; db: Db } & Pick<Services, 'renderer' | 'assets' | 'snapshots' | 'platforms'>;

export class SnapshotExpiredError extends Error {}
export class NothingToInvoiceError extends Error {
  platform: PlatformId;
  constructor(platform: PlatformId) { super(); this.platform = platform; }
}
export class SettingsIncompleteError extends Error {}
export class InvoiceNotFoundError extends Error {}
export class NoShipmentsError extends Error {}
export class NoInvoiceRequestError extends Error {}
export class PdfTooLargeError extends Error {}
export class InvoiceFileExistsError extends Error {}
export class InvoiceNumberTakenError extends Error {}
export class InvoiceNumberChangedError extends Error {}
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

// `assets` overrides the cached font/logo, e.g. for unsaved settings in the sample preview.
export function renderPdf(deps: Pick<InvoiceDeps, 'config' | 'renderer' | 'assets'>, settings: Settings, snapshot: Snapshot, labels: Platform['labels'], invoiceNumber: string, now: Date, preview: boolean, assets: Partial<ReturnType<AssetCache['get']>> = {}) {
  return deps.renderer.renderPdf(renderInvoiceHtml({
    snapshot, settings, ...deps.assets.get(), ...assets,
    invoiceNumber, invoiceDate: now, labels, tz: deps.config.tz, preview,
  }));
}

// The order's position among the year's (or day's) orders in the index; refusals surface as orderIndex errors.
// numberOnConfirm: the order ranks at `now` and its index row is returned for the confirm transaction to insert.
async function invoiceNumberFor(deps: InvoiceDeps, snap: Snapshot, format: string, now: Date): Promise<{ invoiceNumber: string; indexRow?: { orderId: string; rankedAt: string; day: string } }> {
  const platform = platformOf(deps.platforms, snap.platform);
  const perDay = countsPerDay(format);
  if (platform.numberOnConfirm) {
    const indexRow = { orderId: snap.orderId, rankedAt: now.toISOString(), day: localDate(snap.orderDate, deps.config.tz) };
    const { day, sequence } = sequenceAt(deps.db, snap.platform, indexRow, perDay);
    return { invoiceNumber: formatInvoiceNumber(format, sequence, day), indexRow };
  }
  await platform.index.sync();
  upsertOrders(deps.db, snap.platform, [{ orderId: snap.orderId, rankedAt: snap.rankedAt }], deps.config.tz);
  const { day, sequence } = orderSequence(deps.db, snap.platform, snap.orderId, perDay);
  return { invoiceNumber: formatInvoiceNumber(format, sequence, day) };
}

export async function previewPdf(deps: InvoiceDeps, snapshotId: string, now = new Date()): Promise<{ pdf: Buffer; invoiceNumber: string }> {
  const snap = snapshotOrThrow(deps, snapshotId);
  if (invoiceableItems(snap).length === 0) throw new NothingToInvoiceError(snap.platform);
  const settings = getSettings(deps.db);
  const { invoiceNumber } = await invoiceNumberFor(deps, snap, settings.platforms[snap.platform].numberFormat, now);
  return { pdf: await renderPdf(deps, settings, snap, platformOf(deps.platforms, snap.platform).labels, invoiceNumber, now, true), invoiceNumber };
}

// compared as file stems: 'F/0001' and 'F-0001' would share one PDF
const numberTaken = (db: Db, invoiceNumber: string) =>
  (db.prepare('SELECT invoice_number FROM invoices').all() as { invoice_number: string }[]).some((r) => fileStem(r.invoice_number) === fileStem(invoiceNumber));

// Node is single-threaded but renders await; serialise so one process never races itself.
let lock: Promise<unknown> = Promise.resolve();
const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = lock.then(fn);
  lock = run.catch(() => {});
  return run;
};

// `shown`: the number the preview showed; undefined (an older client) skips the check
export const confirmInvoice = (deps: InvoiceDeps, snapshotId: string, now = new Date(), shown?: string): Promise<{ invoiceNumber: string }> =>
  exclusive(() => confirm(deps, snapshotId, now, shown));

async function confirm(deps: InvoiceDeps, snapshotId: string, now: Date, shown?: string) {
  const { db, config } = deps;
  const snap = snapshotOrThrow(deps, snapshotId);
  const items = invoiceableItems(snap);
  const existing = findInvoiceByOrder(db, snap.platform, snap.orderId);
  if (existing) throw new AlreadyInvoicedError(existing.invoice_number);
  if (items.length === 0) throw new NothingToInvoiceError(snap.platform);
  const settings = getSettings(db);
  if (![settings.companyName, settings.street, settings.postalCode, settings.city, settings.kvk, settings.btw].every((v) => v.trim()))
    throw new SettingsIncompleteError();
  const total = invoiceTotals(items, snap.charges).total;
  await mkdir(config.invoicesDir, { recursive: true });

  const { invoiceNumber, indexRow } = await invoiceNumberFor(deps, snap, settings.platforms[snap.platform].numberFormat, now);
  if (shown !== undefined && shown !== invoiceNumber) throw new InvoiceNumberChangedError();
  // before the temp file is written: a temp file of a taken number may be the only copy of that invoice's PDF
  if (numberTaken(db, invoiceNumber)) throw new InvoiceNumberTakenError();
  const final = join(config.invoicesDir, invoiceFileName(invoiceNumber));
  // e.g. a PDF left from an older format or a reset database: refuse rather than inherit it
  if (await stat(final).then(() => true, () => false)) throw new InvoiceFileExistsError(final);
  const pdf = await renderPdf(deps, settings, snap, platformOf(deps.platforms, snap.platform).labels, invoiceNumber, now, false);
  // confirms run one at a time, so the name is ours; a stale one from a crash is overwritten
  const tmp = join(config.invoicesDir, `.tmp-${fileStem(invoiceNumber)}.pdf`);
  let committed = false;
  try {
    await writeFile(tmp, pdf);
    transaction(db, () => {
      const again = findInvoiceByOrder(db, snap.platform, snap.orderId);
      if (again) throw new AlreadyInvoicedError(again.invoice_number);
      // only fires on a cross-process race: exclusive() serialises confirms in this process
      if (numberTaken(db, invoiceNumber)) throw new InvoiceNumberTakenError();
      if (indexRow) upsertOrders(deps.db, snap.platform, [indexRow], config.tz);
      const stamp = now.toISOString();
      const { lastInsertRowid } = db.prepare('INSERT INTO invoices (platform, invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES (?,?,?,?,?,?)')
        .run(snap.platform, invoiceNumber, snap.orderId, snap.customer.company || snap.customer.name, total, stamp);
      // plain INSERT, not upsert: a shipment already tied to another invoice must fail loudly
      const up = db.prepare("INSERT INTO bol_uploads (invoice_id, shipment_id, status, process_id, updated_at) VALUES (?,?,'none',NULL,?)");
      for (const sid of snap.shipmentIds) up.run(lastInsertRowid, sid, stamp);
    });
    committed = true;
    // COPYFILE_EXCL, not rename: never overwrite an existing file (hard links fail on some volumes)
    try { await copyFile(tmp, final, constants.COPYFILE_EXCL); } catch (e) {
      console.error(`invoice ${invoiceNumber} is saved in the database but its PDF is still at ${tmp}`);
      throw e;
    }
    await unlink(tmp).catch(() => {});
    return { invoiceNumber };
  } finally {
    // after commit the temp file may be the only copy of the PDF: keep it
    if (!committed) await unlink(tmp).catch(() => {});
  }
}
