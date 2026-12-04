import type { Config } from './tz.ts';
import type { PlatformId, Snapshot } from '../../server/src/orders.ts';
import type { InvoiceRequest } from '../../server/src/bol/types.ts';
import { normalizeOrderId } from '../../server/src/bol/api.ts';
import type { aggregate, listInvoices, InvoiceRow, Settings, UploadRow } from '../../server/src/db.ts';
import type { VintedForm } from '../../server/src/routes/vinted.ts';

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown>; // the error response's other fields, e.g. numberChanged
  constructor(status: number, message: string, body: Record<string, unknown> = {}) { super(message); this.name = 'ApiError'; this.status = status; this.body = body; }
}

export type OpenRequest = InvoiceRequest & { invoiceNumber?: string };
export type OrderView = { snapshotId: string; order: Omit<Snapshot, 'id' | 'createdAt'>; labels: { order: string; code: string }; existingInvoice: string | null; unshippedCount: number };
export type InvoiceListItem = ReturnType<typeof listInvoices>[number];
export type InvoiceDetail = InvoiceRow & { uploads: UploadRow[]; uploadStatus: ReturnType<typeof aggregate>; requested: boolean };
export type SettingsView = { settings: Settings; fonts: { id: string; label: string }[];
  numbering: Record<PlatformId, { coverageStart: string | null; offsetYear: number | null; offset: number | null }> };

async function send(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`/api${path}`, init).catch((e) => {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError(0, 'Geen verbinding met de server');
  });
  if (res.ok) return res;
  let message = `Er ging iets mis (${res.status})`;
  let body: Record<string, unknown> = {};
  try {
    body = await res.json() ?? {};
    if (typeof body.error === 'string') message = body.error;
  } catch { /* not JSON: keep the generic message */ }
  throw new ApiError(res.status, message, body);
}

const json = async <T>(path: string, init?: RequestInit): Promise<T> => (await send(path, init)).json();
const post = (body: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const num = encodeURIComponent;

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Er ging iets mis');

export const getConfig = () => json<Config>('/config');
export type { VintedForm } from '../../server/src/routes/vinted.ts';
export const postVintedOrder = (form: VintedForm) => json<{ orderId: string }>('/vinted/orders', post(form));
export const getRequests = (refresh = false, signal?: AbortSignal) => json<OpenRequest[]>(`/requests${refresh ? '?refresh=1' : ''}`, { signal });
// The server normalises per platform (e.g. Woo's #1234); the client only drops whitespace.
export const getOrder = (platform: PlatformId, id: string, signal?: AbortSignal) =>
  json<OrderView>(`/${platform}/orders/${num(normalizeOrderId(id))}`, { signal });
// The number the preview shows goes back with confirm: the server refuses (409) if it has changed since.
export const preview = async (snapshotId: string, signal?: AbortSignal): Promise<{ pdf: Blob; invoiceNumber: string }> => {
  const res = await send(`/snapshots/${num(snapshotId)}/preview`, { method: 'POST', signal });
  return { pdf: await res.blob(), invoiceNumber: decodeURIComponent(res.headers.get('X-Invoice-Number') ?? '') };
};
export const confirm = (snapshotId: string, invoiceNumber: string) =>
  json<{ invoiceNumber: string }>(`/snapshots/${num(snapshotId)}/confirm`, post(invoiceNumber ? { invoiceNumber } : {})); // none if a proxy stripped the header
export const invoicePdfUrl = (n: string, download = false) => `/api/invoices/${num(n)}/pdf${download ? '?download=1' : ''}`;
export const getInvoicePdf = async (n: string, signal?: AbortSignal): Promise<Blob> => (await send(`/invoices/${num(n)}/pdf`, { signal })).blob();
export const getInvoices = () => json<InvoiceListItem[]>('/invoices');
export const getInvoice = (n: string) => json<InvoiceDetail>(`/invoices/${num(n)}`);
export const upload = (n: string) => json<{ uploads: UploadRow[] }>(`/invoices/${num(n)}/upload`, { method: 'POST' });
export const getSettings = () => json<SettingsView>('/settings');
export const saveSettings = (patch: Partial<Settings> & { ordersBefore?: number; offsetYear?: number; platform?: PlatformId }) =>
  json<SettingsView>('/settings', post(patch, 'PUT'));
export const numberExample = (format: string) => json<{ formatted: string }>(`/settings/number-example?format=${num(format)}`);
const file = <T>(path: string, f: File) => json<T>(path, { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream' }, body: f });
export const uploadLogo = (f: File) => file<{ ok: true }>('/settings/logo', f);
export const uploadFont = (f: File) => file<{ ok: true }>('/settings/font', f);
export const deleteLogo = () => json<{ ok: true }>('/settings/logo', { method: 'DELETE' });
export const samplePreview = async (settings: Partial<Settings>): Promise<Blob> =>
  (await send('/settings/sample-preview', post(settings))).blob();
