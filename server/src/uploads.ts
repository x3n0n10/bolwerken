import { setTimeout as sleepMs } from 'node:timers/promises';
import type { BolApi } from './bol/api.ts';
import { isBolClientError, ReadOnlyError } from './bol/client.ts';
import type { Config } from './config.ts';
import { findInvoiceByNumber, listProcessingInvoiceIds, listUploads, upsertUpload, type Db } from './db.ts';
import { InvoiceNotFoundError, NoInvoiceRequestError, NoShipmentsError, readInvoicePdf } from './invoices.ts';

export type UploadDeps = {
  config: Config; db: Db; api: Pick<BolApi, 'uploadInvoice' | 'getProcessStatus' | 'listInvoiceRequests'>;
  sleep?: (ms: number) => Promise<unknown>; now?: () => number; // injected by tests
};

const MAX_PDF = 2 * 1024 * 1024;
const GIVE_UP_MS = 5 * 60_000;
const delayMs = (i: number) => Math.min(2 ** (i + 1), 30) * 1000; // 2,4,8,16,30,30...

const running = new Map<number, Promise<void>>(); // one poller per invoice
export const settled = async (): Promise<void> => { await Promise.all(running.values()); };

// shortcut: a bol outage during polling just leaves the row 'processing'; the virus-detected status
// from the invoice-requests list is not mapped, the bol dashboard shows it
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

// One immediate poll (fresh statuses for the caller), then the background poller if rows remain.
export async function refreshUploads(deps: UploadDeps, invoiceId: number): Promise<void> {
  await pollOnce(deps, invoiceId);
  refreshPolling(deps, invoiceId);
}

const uploading = new Map<number, Promise<number>>(); // a double-click must not upload a shipment twice

// Uploads every shipment of the invoice that has no success/processing row; returns the invoice id.
export async function startUpload(deps: UploadDeps, invoiceNumber: string): Promise<number> {
  if (deps.config.readOnly) throw new ReadOnlyError();
  const inv = findInvoiceByNumber(deps.db, invoiceNumber);
  if (!inv) throw new InvoiceNotFoundError();
  let p = uploading.get(inv.id);
  if (!p) {
    p = upload(deps, inv.id, invoiceNumber, inv.order_number).finally(() => uploading.delete(inv.id));
    uploading.set(inv.id, p);
  }
  return p;
}

async function upload(deps: UploadDeps, invoiceId: number, invoiceNumber: string, orderId: string): Promise<number> {
  const rows = listUploads(deps.db, invoiceId);
  if (!rows.length) throw new NoShipmentsError();
  const todo = rows.filter((r) => r.status !== 'success' && r.status !== 'processing');
  if (!todo.length) { refreshPolling(deps, invoiceId); return invoiceId; } // e.g. after a restart
  if (!(await deps.api.listInvoiceRequests()).some((x) => x.orderId === orderId)) throw new NoInvoiceRequestError();
  const pdf = new Uint8Array(await readInvoicePdf(deps, invoiceNumber, MAX_PDF));
  try {
    // sequential: bol rate-limits; a ReadOnlyError or 5xx/network error aborts the rest
    for (const row of todo) {
      const updated_at = new Date((deps.now ?? Date.now)()).toISOString();
      try {
        const process_id = await deps.api.uploadInvoice(row.shipment_id, pdf);
        upsertUpload(deps.db, { ...row, status: 'processing', process_id, updated_at });
      } catch (e) {
        // bol refused this shipment (4xx): mark it, carry on with the others
        // ReadOnlyError is a 403 too, but must abort the rest
        if (!isBolClientError(e) || e instanceof ReadOnlyError) throw e;
        console.error(`upload ${row.shipment_id}:`, e.message);
        upsertUpload(deps.db, { ...row, status: 'failed', updated_at });
      }
    }
  } finally {
    refreshPolling(deps, invoiceId);
  }
  return invoiceId;
}

export const resumePolling = (deps: UploadDeps): void => {
  for (const id of listProcessingInvoiceIds(deps.db)) refreshPolling(deps, id);
};
