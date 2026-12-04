import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import { AssetCache } from '../src/assets.ts';
import { BolError, BolNotFoundError } from '../src/bol/client.ts';
import type { OrderData } from '../src/orders.ts';
import { loadConfig } from '../src/config.ts';
import { getSettings, listInvoices, listUploads, openDb, saveSettings, type Db } from '../src/db.ts';
import { confirmInvoice, previewPdf, type InvoiceDeps } from '../src/invoices.ts';
import { setCoverageStart, setOffset, upsertOrders } from '../src/orderIndex.ts';
import { markSynced } from '../src/bol/sync.ts';
import { createBolPlatform } from '../src/bol/platform.ts';
import { Renderer } from '../src/render/browser.ts';
import { SnapshotStore } from '../src/snapshots.ts';

let renderer: Renderer;
before(async () => { renderer = await Renderer.launch(loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', ...process.env })); });
after(() => renderer.close());

const item = (id: string, shipped: number) => ({ orderItemId: id, code: '8712345678901', title: 'Voorbeeldproduct', unitPrice: 1299, totalPrice: 1299,
  quantity: 1, quantityShipped: shipped, quantityCancelled: 0, shipDate: '2026-11-04' });
const orders: Record<string, OrderData> = {
  '1000001': { orderId: '1000001', platform: 'bol', charges: [], rankedAt: '2026-11-01T10:00:00+01:00', orderDate: '2026-11-01T10:00:00+01:00', customer: { name: 'Jan Jansen', street: 'Voorbeeldstraat 1', postalCode: '1234AB', city: 'Amsterdam', countryCode: 'NL' },
    items: [item('OI1', 1)], shipmentIds: ['S1', 'S2'] },
  '1000002': { orderId: '1000002', platform: 'bol', charges: [], rankedAt: '2026-11-02T10:00:00+01:00', orderDate: '2026-11-02T10:00:00+01:00', customer: { name: 'Piet Pietersen', company: 'Voorbeeld BV', street: 'Voorbeeldstraat 2', postalCode: '1234AB', city: 'Amsterdam', countryCode: 'NL' },
    items: [item('OI2', 1)], shipmentIds: ['S3'] },
  '1000003': { orderId: '1000003', platform: 'bol', charges: [], rankedAt: '2026-11-03T10:00:00+01:00', orderDate: '2026-11-03T10:00:00+01:00', customer: { name: 'Kees Klein', street: 'Voorbeeldstraat 3', postalCode: '1234AB', city: 'Amsterdam', countryCode: 'NL' },
    items: [item('OI3', 0)], shipmentIds: [] },
};
const api = {
  listOrdersChangedOn: async () => [],
  getOrder: async (id: string) => { const o = orders[id]; if (!o) throw new BolNotFoundError(); return structuredClone(o); },
  uploadInvoice: async () => 'P', getProcessStatus: async () => 'success' as const,
  listInvoiceRequests: async () => [{ orderId: '1000001', shipmentId: 'S1', status: 'OPEN', requestedAt: '2026-11-05T00:00:00Z' },
    { orderId: '1000001', shipmentId: 'S2', status: 'OPEN', requestedAt: '2026-11-04T00:00:00Z' }],
};

// Index covering 2026-09-02..2026-11-30 with 99 orders in 2026 before that: 1000001 is the 100th order of 2026.
function seedIndex(db: Db, tz: string) {
  markSynced(db, '2026-11-30');
  setOffset(db, 'bol', 2026, 99);
  upsertOrders(db, 'bol', Object.values(orders).map((o) => ({ orderId: o.orderId, rankedAt: o.rankedAt })), tz);
}

function setup(wrapRender?: (real: Renderer['renderPdf']) => Renderer['renderPdf'], sync: () => Promise<void> = async () => {}) {
  const db = openDb(':memory:');
  saveSettings(db, { companyName: 'Mijn Bedrijf', street: 'Hoofdstraat 1', postalCode: '1000AA', city: 'Utrecht', kvk: '12345678', btw: 'NL123456789B01' });
  const config = loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', DATA_DIR: mkdtempSync(join(tmpdir(), 'data-')), INVOICES_DIR: mkdtempSync(join(tmpdir(), 'inv-')) });
  const real = renderer.renderPdf.bind(renderer);
  const snapshots = new SnapshotStore();
  seedIndex(db, config.tz);
  const bol = { ...createBolPlatform({ db, api, thumbs: { getMany: async () => ({}) }, tz: config.tz }), index: { sync } };
  const services = { api, platforms: { bol }, snapshots, assets: new AssetCache(db, config.dataDir),
    renderer: { renderPdf: wrapRender ? wrapRender(real) : real, rasterize: renderer.rasterize.bind(renderer) } };
  const server = createApp({ config, db, ...services }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const deps: InvoiceDeps = { config, db, renderer: services.renderer, assets: services.assets, snapshots, platforms: services.platforms };
  const post = (path: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });
  const load = async (orderId: string) => (await (await fetch(`${base}/api/bol/orders/${orderId}`)).json()).snapshotId as string;
  const files = () => readdirSync(config.invoicesDir);
  return { db, config, deps, base, post, load, files, close: () => server.close() };
}

test('two concurrent confirms on one snapshot -> one invoice, other gets 409', async () => {
  const t = setup(); const id = await t.load('1000001');
  const rs = await Promise.all([t.post(`/api/snapshots/${id}/confirm`, {}), t.post(`/api/snapshots/${id}/confirm`, {})]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  const conflict = await rs.find((r) => r.status === 409)!.json();
  assert.equal(conflict.invoiceNumber, '2026-0100');
  assert.equal(listInvoices(t.db).length, 1);
  assert.equal(t.files().length, 1);
  t.close();
});

test('confirm numbers by order position', async () => {
  const t = setup(); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/confirm`, {});
  assert.equal(r.status, 200);
  assert.equal((await r.json()).invoiceNumber, '2026-0100');
  assert.deepEqual(t.files(), ['2026-0100.pdf']);
  t.close();
});

test('concurrent confirms on two orders -> each numbered by its own position', async () => {
  const t = setup(); const [a, b] = [await t.load('1000001'), await t.load('1000002')];
  const rs = await Promise.all([b, a].map((id) => t.post(`/api/snapshots/${id}/confirm`, {})));
  assert.deepEqual((await Promise.all(rs.map((r) => r.json()))).map((j) => j.invoiceNumber), ['2026-0101', '2026-0100']);
  t.close();
});

test('missing offset refuses with 409', async () => {
  const t = setup(); t.db.prepare('DELETE FROM year_offsets').run(); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/confirm`, {});
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, 'Vul bij Instellingen in hoeveel bestellingen er in 2026 waren vóór de app begon te tellen');
  assert.equal(listInvoices(t.db).length, 0);
  assert.deepEqual(t.files(), []);
  t.close();
});

test('order before the indexed period refuses with 409; empty index with 503', async () => {
  const t = setup();
  const get = t.deps.snapshots.get.bind(t.deps.snapshots);
  t.deps.snapshots.get = (id) => id === 'old' ? { ...orders['1000001'], orderId: '1000008', platform: 'bol', rankedAt: '2026-08-01T10:00:00Z', orderDate: '2026-08-01T10:00:00Z', id, createdAt: 0, thumbnails: {} } : get(id);
  const old = await t.post('/api/snapshots/old/confirm', {});
  assert.equal(old.status, 409);
  assert.equal((await old.json()).error, 'Deze bestelling is van vóór de periode die de app kent; het nummer kan niet bepaald worden');
  t.db.prepare('DELETE FROM meta').run();
  const r = await t.post(`/api/snapshots/${await t.load('1000002')}/confirm`, {});
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, 'De bestellingen worden nog opgehaald, probeer het zo opnieuw');
  assert.equal(listInvoices(t.db).length, 0);
  t.close();
});

test('sync failure refuses confirm', async () => {
  const t = setup(undefined, async () => { throw new BolError(503, 'down'); }); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/confirm`, {});
  assert.equal(r.status, 502);
  assert.equal(listInvoices(t.db).length, 0);
  assert.deepEqual(t.files(), []);
  t.close();
});

test('taken number refused', async () => {
  const t = setup(); const id = await t.load('1000001');
  t.db.prepare("INSERT INTO invoices (platform, invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES ('bol',?,?,?,?,?)").run('2026/0100', '999', 'x', 1, 'x');
  const r = await t.post(`/api/snapshots/${id}/confirm`, {});
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, 'Dit factuurnummer is al gebruikt; controleer het aantal bestellingen of het nummerformaat bij Instellingen');
  assert.equal(listInvoices(t.db).length, 1);
  assert.deepEqual(t.files(), []);
  t.close();
});

test('final file already exists (e.g. older format with / instead of -) -> 409 before the transaction, nothing written', async () => {
  const t = setup(); const id = await t.load('1000001');
  const final = join(t.config.invoicesDir, '2026-0100.pdf');
  writeFileSync(final, 'old');
  const r = await t.post(`/api/snapshots/${id}/confirm`, {});
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /al een PDF met dit factuurnummer/);
  assert.equal(readFileSync(final, 'utf8'), 'old');
  assert.equal(listInvoices(t.db).length, 0);
  assert.deepEqual(t.files(), ['2026-0100.pdf']);
  t.close();
});

test('render failure -> no row, no file', async () => {
  const t = setup(() => async () => { throw new Error('boom'); }); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/confirm`, {});
  assert.equal(r.status, 500);
  assert.deepEqual(await r.json(), { error: 'Er ging iets mis' });
  assert.equal(listInvoices(t.db).length, 0);
  assert.deepEqual(t.files(), []);
  t.close();
});

test('expired snapshot -> 410, invoices dir empty', async () => {
  const t = setup();
  const r = await t.post('/api/snapshots/nope/confirm', {});
  assert.equal(r.status, 410);
  assert.equal((await r.json()).error, 'Deze bestelling is verlopen, laad hem opnieuw');
  assert.deepEqual(t.files(), []);
  t.close();
});

test('order with nothing shipped -> 422 on preview and confirm', async () => {
  const t = setup(); const id = await t.load('1000003');
  assert.equal((await t.post(`/api/snapshots/${id}/preview`, {})).status, 422);
  assert.equal((await t.post(`/api/snapshots/${id}/confirm`, {})).status, 422);
  assert.equal(listInvoices(t.db).length, 0);
  t.close();
});

test('incomplete company settings -> 422 on confirm, preview still works', async () => {
  const t = setup(); saveSettings(t.db, { kvk: '' }); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/confirm`, {});
  assert.equal(r.status, 422);
  assert.match((await r.json()).error, /bedrijfsgegevens/);
  assert.equal((await t.post(`/api/snapshots/${id}/preview`, {})).status, 200);
  t.close();
});

test('GET /api/bol/orders/" 12ab " -> 400; unknown -> 404 Dutch message; alphanumeric ids accepted', async () => {
  const t = setup();
  for (const id of [' 12ab ', '1234-5678']) {
    const bad = await fetch(`${t.base}/api/bol/orders/${encodeURIComponent(id)}`);
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, 'Ongeldig bestelnummer');
  }
  assert.equal((await fetch(`${t.base}/api/bol/orders/A2K8290LP8`)).status, 404);
  const nf = await fetch(`${t.base}/api/bol/orders/9999999`);
  assert.equal(nf.status, 404);
  assert.equal((await nf.json()).error, 'Bestelling niet gevonden of ouder dan 3 maanden');
  t.close();
});

test('order response and requests carry invoice info', async () => {
  const t = setup(); const id = await t.load('1000001');
  await t.post(`/api/snapshots/${id}/confirm`, {});
  const o = await (await fetch(`${t.base}/api/bol/orders/1000001`)).json();
  assert.equal(o.existingInvoice, '2026-0100');
  assert.equal(o.unshippedCount, 0);
  assert.equal(o.order.platform, 'bol');
  assert.deepEqual(o.labels, { order: 'Bestelnummer bol', code: 'EAN' });
  const reqs = await (await fetch(`${t.base}/api/requests`)).json();
  assert.equal(reqs[0].invoiceNumber, '2026-0100');
  t.close();
});

test('requests: one row per order, earliest requestedAt kept', async () => {
  const t = setup();
  const reqs = await (await fetch(`${t.base}/api/requests`)).json();
  assert.deepEqual(reqs.map((r: { orderId: string; requestedAt: string }) => [r.orderId, r.requestedAt]), [['1000001', '2026-11-04T00:00:00Z']]);
  t.close();
});

test('requests: orders outside the 3-month index window are left out', async () => {
  const t = setup();
  const real = api.listInvoiceRequests;
  api.listInvoiceRequests = async () => [...await real(), { orderId: '9999999', shipmentId: 'S9', status: 'OPEN', requestedAt: '2026-11-04T00:00:00Z' }];
  try {
    const reqs = await (await fetch(`${t.base}/api/requests`)).json();
    assert.deepEqual(reqs.map((r: { orderId: string }) => r.orderId), ['1000001']);
  } finally { api.listInvoiceRequests = real; t.close(); }
});

test('preview shows the same number and writes nothing', async () => {
  let html = '';
  const t = setup((real) => async (h) => { html = h; return real(h); }); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/preview`, {});
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal((await r.arrayBuffer()).byteLength > 1000, true);
  assert.match(html, /2026-0100/);
  assert.equal(listInvoices(t.db).length, 0);
  assert.deepEqual(t.files(), []);
  t.close();
});

test('preview tells the number; confirm with that number succeeds', async () => {
  const t = setup(); const id = await t.load('1000001');
  const n = decodeURIComponent((await t.post(`/api/snapshots/${id}/preview`, {})).headers.get('x-invoice-number') ?? '');
  assert.equal(n, '2026-0100');
  const r = await t.post(`/api/snapshots/${id}/confirm`, { invoiceNumber: n });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).invoiceNumber, '2026-0100');
  t.close();
});

test('confirm with an empty number (header stripped by a proxy) skips the check', async () => {
  const t = setup(); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/confirm`, { invoiceNumber: '' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).invoiceNumber, '2026-0100');
  t.close();
});

test('confirm with a different number than it would assign -> 409, nothing written', async () => {
  const t = setup(); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/confirm`, { invoiceNumber: '2026-0099' });
  assert.equal(r.status, 409);
  assert.deepEqual(await r.json(), { error: 'Het factuurnummer is veranderd; bekijk het voorbeeld opnieuw', numberChanged: true });
  assert.equal(listInvoices(t.db).length, 0);
  assert.deepEqual(t.files(), []);
  t.close();
});

test('a stale temp file from an earlier crash is overwritten, not reused', async () => {
  const t = setup(); const id = await t.load('1000001');
  writeFileSync(join(t.config.invoicesDir, '.tmp-2026-0100.pdf'), 'stale');
  assert.equal((await t.post(`/api/snapshots/${id}/confirm`, {})).status, 200);
  assert.deepEqual(t.files(), ['2026-0100.pdf']);
  assert.equal(readFileSync(join(t.config.invoicesDir, '2026-0100.pdf')).subarray(0, 4).toString(), '%PDF');
  t.close();
});

test('order placed 2026-12-31T23:30Z numbered in 2027', async () => {
  const t = setup();
  t.deps.snapshots.get = () => ({ ...orders['1000001'], orderId: '1000009', platform: 'bol', rankedAt: '2026-12-31T23:30:00Z', orderDate: '2026-12-31T23:30:00Z', id: 's', createdAt: 0, thumbnails: {} });
  const r = await confirmInvoice(t.deps, 's', new Date('2027-03-01T12:00:00+01:00'));
  assert.equal(r.invoiceNumber, '2027-0001');
  t.close();
});

test('stored PDF is byte-identical on re-download; download flag sets attachment', async () => {
  const t = setup(); const id = await t.load('1000001');
  const { invoiceNumber } = await (await t.post(`/api/snapshots/${id}/confirm`, {})).json();
  const onDisk = readFileSync(join(t.config.invoicesDir, `${invoiceNumber}.pdf`));
  const a = await fetch(`${t.base}/api/invoices/${invoiceNumber}/pdf`);
  assert.equal(a.headers.get('content-security-policy'), null);
  assert.equal(a.headers.get('x-content-type-options'), 'nosniff');
  assert.match(a.headers.get('content-disposition')!, /^inline; filename="[\w-]+\.pdf"$/);
  assert.ok(Buffer.from(await a.arrayBuffer()).equals(onDisk));
  const b = await fetch(`${t.base}/api/invoices/${invoiceNumber}/pdf?download=1`);
  assert.match(b.headers.get('content-disposition')!, /^attachment/);
  assert.ok(Buffer.from(await b.arrayBuffer()).equals(onDisk));
  assert.equal((await fetch(`${t.base}/api/invoices/2000-9999/pdf`)).status, 404);
  t.close();
});

test('confirm creates one bol_uploads row (status none) per shipment', async () => {
  const t = setup(); const id = await t.load('1000001');
  const { invoiceNumber } = await (await t.post(`/api/snapshots/${id}/confirm`, {})).json();
  const detail = await (await fetch(`${t.base}/api/invoices/${invoiceNumber}`)).json();
  assert.deepEqual(detail.uploads.map((u: { shipment_id: string; status: string }) => [u.shipment_id, u.status]), [['S1', 'none'], ['S2', 'none']]);
  assert.equal(listUploads(t.db, detail.id).length, 2);
  assert.equal(detail.requested, true);
  assert.equal(detail.uploadStatus, 'none');
  assert.equal((await (await fetch(`${t.base}/api/invoices`)).json())[0].uploadStatus, 'none');
  t.close();
});

test('invoice detail: requested is false without an open bol request, and when bol is unreachable', async () => {
  const t = setup();
  const { invoiceNumber } = await (await t.post(`/api/snapshots/${await t.load('1000002')}/confirm`, {})).json();
  assert.equal((await (await fetch(`${t.base}/api/invoices/${invoiceNumber}`)).json()).requested, false);
  const real = api.listInvoiceRequests;
  api.listInvoiceRequests = async () => { throw new Error('down'); };
  try {
    const r = await fetch(`${t.base}/api/invoices/${invoiceNumber}`);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).requested, false);
  } finally { api.listInvoiceRequests = real; t.close(); }
});

test('history row stores the items total and company as customer name', async () => {
  const t = setup();
  await t.post(`/api/snapshots/${await t.load('1000002')}/confirm`, {});
  const rows = listInvoices(t.db);
  assert.equal(rows[0].total_incl_vat, 1299);
  assert.equal(rows[0].customer_name, 'Voorbeeld BV');
  t.close();
});

test('unknown platform in the URL gives 404', async () => {
  const t = setup();
  for (const p of ['acme', 'woo', 'constructor']) {
    const r = await fetch(`${t.base}/api/${p}/orders/1000001`);
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { error: 'Onbekend platform' });
  }
  t.close();
});

test('config lists enabled platforms', async () => {
  const t = setup();
  assert.deepEqual((await (await fetch(`${t.base}/api/config`)).json()).platforms, [{ id: 'bol', uploads: true }]);
  t.close();
});

test('invoice rows and detail carry the platform; requests are 404 without bol', async () => {
  const t = setup();
  const { invoiceNumber } = await (await t.post(`/api/snapshots/${await t.load('1000001')}/confirm`, {})).json();
  assert.equal((await (await fetch(`${t.base}/api/invoices`)).json())[0].platform, 'bol');
  assert.equal((await (await fetch(`${t.base}/api/invoices/${invoiceNumber}`)).json()).platform, 'bol');
  t.close();
  const db = openDb(':memory:');
  const config = loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x' });
  const s = createApp({ config, db, api, platforms: {}, snapshots: new SnapshotStore(), assets: new AssetCache(db, config.dataDir),
    renderer: { renderPdf: async () => Buffer.alloc(0), rasterize: async () => Buffer.alloc(0) } }).listen(0);
  const r = await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/api/requests`);
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { error: 'Niet gevonden' });
  s.close();
});

test('requests list ignores an invoice for the same order number on another platform', async () => {
  const t = setup();
  t.db.prepare("INSERT INTO invoices (platform, invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES ('woo','W1','1000001','x',1,'x')").run();
  const reqs = await (await fetch(`${t.base}/api/requests`)).json();
  assert.equal(reqs[0].invoiceNumber, undefined);
  t.close();
});

test('woo invoice detail: requested is false and bol is not asked', async () => {
  const t = setup();
  t.db.prepare("INSERT INTO invoices (platform, invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES ('woo','W2026-0001','1000001','x',1,'x')").run();
  const real = api.listInvoiceRequests;
  let asked = 0;
  api.listInvoiceRequests = async () => { asked++; return real(); };
  try {
    const d = await (await fetch(`${t.base}/api/invoices/W2026-0001`)).json();
    assert.equal(d.platform, 'woo');
    assert.equal(d.requested, false);
    assert.equal(asked, 0);
  } finally { api.listInvoiceRequests = real; t.close(); }
});

test('number-on-confirm: per-day numbers in confirm order, previews take none', async () => {
  const t = setup();
  const format = 'V{YYYY}-{MM}{DD}{NUMBER:3}';
  saveSettings(t.db, { platforms: { ...getSettings(t.db).platforms, vinted: { numberFormat: format, paymentLine: 'x' } } });
  setCoverageStart(t.db, 'vinted', '2000-01-01');
  const deps: InvoiceDeps = { ...t.deps, platforms: { vinted: { id: 'vinted', numberOnConfirm: true, labels: { order: 'Bestelling', code: 'Code' },
    parseOrderId: (i) => i, getOrder: async () => { throw new Error('unused'); }, thumbnails: async () => ({}), index: { sync: async () => { throw new Error('no sync'); } }, uploads: false } } };
  const snap = (orderId: string, orderDate: string) => deps.snapshots.put({ ...orders['1000001'], orderId, platform: 'vinted', orderDate, rankedAt: orderDate, shipmentIds: [] }, {});
  const at = (n: number) => new Date(`2026-12-04T10:0${n}:00Z`);
  const confirm = async (orderId: string, orderDate: string, n: number) => (await confirmInvoice(deps, snap(orderId, orderDate).id, at(n))).invoiceNumber;
  assert.equal(await confirm('A', '2026-12-02T09:00:00Z', 1), 'V2026-1202001');
  assert.equal(await confirm('B', '2026-12-02T10:00:00Z', 2), 'V2026-1202002');
  assert.equal((await previewPdf(deps, snap('C', '2026-12-02T11:00:00Z').id, at(3))).invoiceNumber, 'V2026-1202003');
  assert.equal(await confirm('D', '2026-12-02T12:00:00Z', 4), 'V2026-1202003');
  assert.equal(await confirm('E', '2026-12-03T12:00:00Z', 5), 'V2026-1203001');
  assert.equal(await confirm('F', '2026-12-02T13:00:00Z', 6), 'V2026-1202004');
  t.close();
});
