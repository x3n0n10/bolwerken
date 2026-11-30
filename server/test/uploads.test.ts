import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import { AssetCache } from '../src/assets.ts';
import { BolError, ReadOnlyError } from '../src/bol/client.ts';
import { loadConfig } from '../src/config.ts';
import { listUploads, openDb, upsertUpload } from '../src/db.ts';
import { invoiceFileName, InvoiceNotFoundError, NoInvoiceRequestError, NoShipmentsError, PdfTooLargeError } from '../src/invoices.ts';
import { apiErrorHandler } from '../src/http/errors.ts';
import { SnapshotStore } from '../src/snapshots.ts';
import { refreshPolling, resumePolling, settled, startUpload, type UploadDeps } from '../src/uploads.ts';

type Status = 'pending' | 'success' | 'failure';
const NUMBER = '2026/0001';

function setup(opts: { requested?: boolean; shipments?: string[]; statuses?: (id: string, call: number) => Status; pdfBytes?: number; env?: Record<string, string> } = {}) {
  const shipments = opts.shipments ?? ['S1', 'S2'];
  const db = openDb(':memory:');
  const config = loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', INVOICES_DIR: mkdtempSync(join(tmpdir(), 'inv-')), ...opts.env });
  writeFileSync(join(config.invoicesDir, invoiceFileName(NUMBER)), Buffer.alloc(opts.pdfBytes ?? 1000, 1));
  const { lastInsertRowid } = db.prepare("INSERT INTO invoices (invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES (?,?,?,?,?)")
    .run(NUMBER, '1000001', 'Jan Jansen', 1299, '2026-11-05T00:00:00Z');
  const id = Number(lastInsertRowid);
  for (const s of shipments) upsertUpload(db, { invoice_id: id, shipment_id: s, status: 'none', process_id: null, updated_at: 'x' });
  const uploaded: string[] = [];
  const calls = new Map<string, number>();
  const api: UploadDeps['api'] = {
    uploadInvoice: async (s: string) => { uploaded.push(s); return `P-${s}`; },
    getProcessStatus: async (p: string) => { const n = (calls.get(p) ?? 0) + 1; calls.set(p, n); return (opts.statuses ?? (() => 'success'))(p, n); },
    listInvoiceRequests: async () => opts.requested === false ? [] : [{ orderId: '1000001', shipmentId: 'S1', status: 'OPEN', requestedAt: '' }],
  };
  let t = 1_000_000;
  const sleeps: number[] = [];
  const deps: UploadDeps = { config, db, api, now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; } };
  return { db, config, id, deps, api, uploaded, sleeps, shipments };
}
const statuses = (db: ReturnType<typeof setup>['db'], id: number) => listUploads(db, id).map((r) => r.status);

test('two shipments -> two uploads, polled to success', async () => {
  const t = setup();
  await startUpload(t.deps, NUMBER);
  await settled();
  assert.deepEqual(t.uploaded, ['S1', 'S2']);
  assert.deepEqual(listUploads(t.db, t.id).map((r) => [r.status, r.process_id]), [['success', 'P-S1'], ['success', 'P-S2']]);
  assert.deepEqual(t.sleeps, [2000]);
});

test('no open bol invoice request -> refused, nothing uploaded', async () => {
  const t = setup({ requested: false });
  await assert.rejects(startUpload(t.deps, NUMBER), NoInvoiceRequestError);
  assert.deepEqual(t.uploaded, []);
});

test('existing success row is skipped on retry', async () => {
  const t = setup();
  upsertUpload(t.db, { invoice_id: t.id, shipment_id: 'S1', status: 'success', process_id: 'P-old', updated_at: 'x' });
  await startUpload(t.deps, NUMBER);
  await settled();
  assert.deepEqual(t.uploaded, ['S2']);
});

test('failure, then retry -> success', async () => {
  let fail = true;
  const t = setup({ shipments: ['S1'], statuses: () => (fail ? 'failure' : 'success') });
  await startUpload(t.deps, NUMBER);
  await settled();
  assert.deepEqual(statuses(t.db, t.id), ['failed']);
  fail = false;
  await startUpload(t.deps, NUMBER);
  await settled();
  assert.deepEqual(statuses(t.db, t.id), ['success']);
  assert.deepEqual(t.uploaded, ['S1', 'S1']);
});

test('poll schedule 2,4,8,16,30... and gives up at 5 min as processing', async () => {
  const t = setup({ shipments: ['S1'], statuses: () => 'pending' });
  await startUpload(t.deps, NUMBER);
  await settled();
  assert.deepEqual(t.sleeps, [2, 4, 8, 16, ...Array(9).fill(30)].map((s) => s * 1000));
  assert.deepEqual(statuses(t.db, t.id), ['processing']);
  // "Status opnieuw controleren": restart polling
  t.api.getProcessStatus = async () => 'success';
  refreshPolling(t.deps, t.id);
  await settled();
  assert.deepEqual(statuses(t.db, t.id), ['success']);
});

test('one poller per invoice: a second start while running is a no-op', async () => {
  const t = setup({ shipments: ['S1'], statuses: () => 'pending' });
  await startUpload(t.deps, NUMBER);
  refreshPolling(t.deps, t.id);
  await settled();
  assert.equal(t.sleeps.length, 13);
});

test('PDF over 2 MB is refused before calling bol', async () => {
  const t = setup({ pdfBytes: 2 * 1024 * 1024 + 1 });
  await assert.rejects(startUpload(t.deps, NUMBER), PdfTooLargeError);
  assert.deepEqual(t.uploaded, []);
});

test('ReadOnlyError stops remaining shipments and propagates', async () => {
  const t = setup();
  t.api.uploadInvoice = async (s) => { t.uploaded.push(s); throw new ReadOnlyError(); };
  await assert.rejects(startUpload(t.deps, NUMBER), ReadOnlyError);
  assert.deepEqual(t.uploaded, ['S1']);
});

test('bol 4xx on one shipment -> that row failed, others still uploaded; 5xx aborts', async () => {
  const t = setup({ shipments: ['S1', 'S2', 'S3'] });
  t.api.uploadInvoice = async (s) => { t.uploaded.push(s); if (s === 'S1') throw new BolError(400, 'bol gaf een fout (400): Bad request'); return `P-${s}`; };
  await startUpload(t.deps, NUMBER); await settled();
  assert.deepEqual(t.uploaded, ['S1', 'S2', 'S3']);
  assert.deepEqual(statuses(t.db, t.id), ['failed', 'success', 'success']);
  const u = setup();
  u.api.uploadInvoice = async (s) => { u.uploaded.push(s); throw new BolError(503, 'bol gaf een fout (503)'); };
  await assert.rejects(startUpload(u.deps, NUMBER), BolError);
  assert.deepEqual(u.uploaded, ['S1']);
  assert.deepEqual(statuses(u.db, u.id), ['none', 'none']);
});

test('resumePolling picks up a processing row from a previous run', async () => {
  const t = setup({ shipments: ['S1'] });
  upsertUpload(t.db, { invoice_id: t.id, shipment_id: 'S1', status: 'processing', process_id: 'P-1', updated_at: 'x' });
  resumePolling(t.deps);
  await settled();
  assert.deepEqual(statuses(t.db, t.id), ['success']);
  assert.deepEqual(t.uploaded, []);
});

test('concurrent starts upload each shipment once', async () => {
  const t = setup();
  const [a, b] = await Promise.all([startUpload(t.deps, NUMBER), startUpload(t.deps, NUMBER)]);
  await settled();
  assert.equal(a, b);
  assert.deepEqual(t.uploaded, ['S1', 'S2']);
});

test('processing rows are not re-uploaded, but polling resumes', async () => {
  const t = setup({ shipments: ['S1'] });
  upsertUpload(t.db, { invoice_id: t.id, shipment_id: 'S1', status: 'processing', process_id: 'P-1', updated_at: 'x' });
  await startUpload(t.deps, NUMBER);
  await settled();
  assert.deepEqual(t.uploaded, []);
  assert.deepEqual(statuses(t.db, t.id), ['success']);
});

test('missing PDF -> InvoiceNotFoundError (404 via handler)', async () => {
  const t = setup();
  unlinkSync(join(t.config.invoicesDir, invoiceFileName(NUMBER)));
  await assert.rejects(startUpload(t.deps, NUMBER), InvoiceNotFoundError);
  assert.deepEqual(t.uploaded, []);
});

test('refresh polls once immediately: response shows fresh status', async () => {
  const t = setup({ shipments: ['S1'] });
  upsertUpload(t.db, { invoice_id: t.id, shipment_id: 'S1', status: 'processing', process_id: 'P-1', updated_at: 'x' });
  const { s, post } = server(t);
  try {
    const r = await post(url + '/refresh');
    assert.equal(r.status, 202);
    assert.deepEqual((await r.json() as { uploads: { status: string }[] }).uploads.map((u) => u.status), ['success']);
  } finally { s.close(); }
});

function server(t: ReturnType<typeof setup>) {
  const services = { orderSync: { sync: async () => {} }, api: { ...t.api, getOrder: async () => { throw new Error('unused'); } },
    renderer: { renderPdf: async () => Buffer.alloc(0), rasterize: async () => Buffer.alloc(0) }, thumbs: { getMany: async () => ({}) },
    snapshots: new SnapshotStore(), assets: new AssetCache(t.db, t.config.dataDir) };
  const s = createApp({ config: t.config, db: t.db, ...services }).listen(0);
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const post = (path: string) => fetch(base + path, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } });
  return { s, base, post };
}
const url = `/api/invoices/${encodeURIComponent(NUMBER)}/upload`;

test('POST upload and refresh -> 202 with rows; GET /api/config', async () => {
  const t = setup();
  for (const sid of t.shipments) upsertUpload(t.db, { invoice_id: t.id, shipment_id: sid, status: 'success', process_id: 'P', updated_at: 'x' });
  const { s, base, post } = server(t);
  try {
    for (const path of [url, url + '/refresh']) {
      const r = await post(path);
      assert.equal(r.status, 202);
      const body = await r.json() as { uploads: { shipment_id: string }[] };
      assert.deepEqual(body.uploads.map((u) => u.shipment_id), ['S1', 'S2']);
    }
    assert.deepEqual(t.uploaded, []);
    assert.deepEqual(await (await fetch(base + '/api/config')).json(), { readOnly: false, demo: false, tz: 'Europe/Amsterdam' });
  } finally { s.close(); }
});

test('READ_ONLY -> 403 and no uploadInvoice call', async () => {
  const t = setup({ env: { READ_ONLY: 'true' } });
  const { s, base, post } = server(t);
  try {
    const r = await post(url);
    assert.equal(r.status, 403);
    assert.deepEqual(await r.json(), { error: 'Alleen-lezen modus: uploaden staat uit' });
    assert.deepEqual(t.uploaded, []);
    assert.deepEqual(await (await fetch(base + '/api/config')).json(), { readOnly: true, demo: false, tz: 'Europe/Amsterdam' });
  } finally { s.close(); }
});

test('no shipments -> 409; unknown invoice -> 404', async () => {
  const t = setup({ shipments: [] });
  await assert.rejects(startUpload(t.deps, NUMBER), NoShipmentsError);
  await assert.rejects(startUpload(t.deps, 'nope'), InvoiceNotFoundError);
  const { s, post } = server(t);
  try {
    const r = await post(url);
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { error: 'Deze bestelling heeft nog geen zending bij bol' });
    assert.equal((await post('/api/invoices/nope/upload')).status, 404);
  } finally { s.close(); }
});

test('error handler: bol 4xx message passed through, 5xx/network generic', () => {
  const out: [number, unknown][] = [];
  const res = { status: (c: number) => ({ json: (b: unknown) => out.push([c, b]) }) } as any;
  for (const e of [new BolError(400, 'bol gaf een fout (400): Bad request'), new BolError(503, 'bol gaf een fout (503)'), new BolError(0, 'bol is niet bereikbaar')])
    apiErrorHandler(e, {} as any, res, () => {});
  assert.deepEqual(out, [[502, { error: 'bol gaf een fout (400): Bad request' }],
    [502, { error: 'bol is niet bereikbaar of gaf een fout' }], [502, { error: 'bol is niet bereikbaar of gaf een fout' }]]);
});
