import { setTimeout as sleepMs } from 'node:timers/promises';
import type { BolApi } from './bol/api.ts';
import { ReadOnlyError } from './bol/client.ts';
import type { Config } from './config.ts';
import { findInvoiceByNumber, listProcessingInvoiceIds, listUploads, upsertUpload, type Db } from './db.ts';
import { InvoiceNotFoundError, NoShipmentsError, readInvoicePdf } from './invoices.ts';

export type UploadDeps = {
  config: Config; db: Db; api: Pick<BolApi, 'uploadInvoice' | 'getProcessStatus'>;
  sleep?: (ms: number) => Promise<unknown>; now?: () => number; // injected by tests
};

const MAX_PDF = 2 * 1024 * 1024;
const GIVE_UP_MS = 5 * 60_000;
const delayMs = (i: number) => Math.min(2 ** (i + 1), 30) * 1000; // 2,4,8,16,30,30...

const running = new Map<number, Promise<void>>(); // one poller per invoice
export const settled = async (): Promise<void> => { await Promise.all(running.values()); };

// shortcut: a bol outage during polling just leaves the row 'processing'; virus-detected requests
// are not mapped (bol reports those as a failed process anyway)
async function pollOnce(deps: UploadDeps, invoiceId: number): Promise<boolean> {
  const stamp = () => new Date((deps.now ?? Date.now)()).toISOString();
  let pending = false;
  for (const row of listUploads(deps.db, invoiceId)) {
    if (row.status !== 'processing' || !row.process_id) continue;
    try {
      const s = await deps.api.getProcessStatus(row.process_id);
      if (s === 'pending') { pending = true; continue; }
      upsertUpload(deps.db, { ...row, status: s === 'success' ? 'success' : 'failed', updated_at: stamp() });
    } catch (e) {
      console.error('process status:', e instanceof Error ? e.message : String(e));
      pending = true;
    }
  }
  return pending;
}

export function refreshPolling(deps: UploadDeps, invoiceId: number): void {
  if (running.has(invoiceId) || !listUploads(deps.db, invoiceId).some((r) => r.status === 'processing')) return;
  const sleep = deps.sleep ?? sleepMs;
  const now = deps.now ?? Date.now;
  const p = (async () => {
    const start = now();
    for (let i = 0; now() - start < GIVE_UP_MS; i++) {
      await sleep(delayMs(i));
      if (!(await pollOnce(deps, invoiceId))) return;
    }
  })().catch((e) => console.error('poller:', e instanceof Error ? e.message : String(e)))
    .finally(() => running.delete(invoiceId));
  running.set(invoiceId, p);
}

// Uploads every shipment of the invoice that has no success/processing row; returns the invoice id.
export async function startUpload(deps: UploadDeps, invoiceNumber: string): Promise<number> {
  if (deps.config.readOnly) throw new ReadOnlyError();
  const inv = findInvoiceByNumber(deps.db, invoiceNumber);
  if (!inv) throw new InvoiceNotFoundError();
  const rows = listUploads(deps.db, inv.id);
  if (!rows.length) throw new NoShipmentsError();
  const todo = rows.filter((r) => r.status !== 'success' && r.status !== 'processing');
  if (!todo.length) return inv.id;
  const pdf = new Uint8Array(await readInvoicePdf(deps, invoiceNumber, MAX_PDF));
  try {
    // sequential: bol rate-limits; a ReadOnlyError aborts the rest
    for (const row of todo) {
      const process_id = await deps.api.uploadInvoice(row.shipment_id, pdf);
      upsertUpload(deps.db, { ...row, status: 'processing', process_id, updated_at: new Date((deps.now ?? Date.now)()).toISOString() });
    }
  } finally {
    refreshPolling(deps, inv.id);
  }
  return inv.id;
}

export const resumePolling = (deps: UploadDeps): void => {
  for (const id of listProcessingInvoiceIds(deps.db)) refreshPolling(deps, id);
};
