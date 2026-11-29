import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import { AssetCache } from '../src/assets.ts';
import { BolNotFoundError } from '../src/bol/client.ts';
import type { OrderData } from '../src/bol/types.ts';
import { loadConfig } from '../src/config.ts';
import { listInvoices, listUploads, openDb, saveSettings } from '../src/db.ts';
import { confirmInvoice, type InvoiceDeps } from '../src/invoices.ts';
import { counterScope, peekNextNumber, setNextValue } from '../src/numbering.ts';
import { Renderer } from '../src/render/browser.ts';
import { SnapshotStore } from '../src/snapshots.ts';

let renderer: Renderer;
before(async () => { renderer = await Renderer.launch(loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', ...process.env })); });
after(() => renderer.close());

const item = (id: string, shipped: number) => ({ orderItemId: id, ean: '8712345678901', title: 'Voorbeeldproduct', unitPrice: 1299, totalPrice: 1299,
  quantity: 1, quantityShipped: shipped, quantityCancelled: 0, shipDate: '2026-11-04' });
const orders: Record<string, OrderData> = {
  '1000001': { orderId: '1000001', orderDate: '2026-11-01T10:00:00+01:00', customer: { name: 'Jan Jansen', street: 'Voorbeeldstraat 1', postalCode: '1234AB', city: 'Amsterdam', countryCode: 'NL' },
    items: [item('OI1', 1)], shippingCost: null, shipmentIds: ['S1', 'S2'] },
  '1000002': { orderId: '1000002', orderDate: '2026-11-02T10:00:00+01:00', customer: { name: 'Piet Pietersen', company: 'Voorbeeld BV', street: 'Voorbeeldstraat 2', postalCode: '1234AB', city: 'Amsterdam', countryCode: 'NL' },
    items: [item('OI2', 1)], shippingCost: 495, shipmentIds: ['S3'] },
  '1000003': { orderId: '1000003', orderDate: '2026-11-03T10:00:00+01:00', customer: { name: 'Kees Klein', street: 'Voorbeeldstraat 3', postalCode: '1234AB', city: 'Amsterdam', countryCode: 'NL' },
    items: [item('OI3', 0)], shippingCost: null, shipmentIds: [] },
};
const api = {
  getOrder: async (id: string) => { const o = orders[id]; if (!o) throw new BolNotFoundError(); return structuredClone(o); },
  uploadInvoice: async () => 'P', getProcessStatus: async () => 'success' as const,
  listInvoiceRequests: async () => [{ orderId: '1000001', shipmentId: 'S1', status: 'OPEN', requestedAt: '2026-11-05T00:00:00Z' },
    { orderId: '1000001', shipmentId: 'S2', status: 'OPEN', requestedAt: '2026-11-04T00:00:00Z' }],
};

const year = (tz: string) => counterScope('{YYYY}-{NUMBER:4}', new Date(), tz);

function setup(wrapRender?: (real: Renderer['renderPdf']) => Renderer['renderPdf']) {
  const db = openDb(':memory:');
  saveSettings(db, { companyName: 'Mijn Bedrijf', street: 'Hoofdstraat 1', postalCode: '1000AA', city: 'Utrecht', kvk: '12345678', btw: 'NL123456789B01' });
  const config = loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', DATA_DIR: mkdtempSync(join(tmpdir(), 'data-')), INVOICES_DIR: mkdtempSync(join(tmpdir(), 'inv-')) });
  const real = renderer.renderPdf.bind(renderer);
  const snapshots = new SnapshotStore();
  const services = { api, thumbs: { getMany: async () => ({}) }, snapshots, assets: new AssetCache(db, config.dataDir),
    renderer: { renderPdf: wrapRender ? wrapRender(real) : real, rasterize: renderer.rasterize.bind(renderer) } };
  const server = createApp({ config, db, ...services }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const deps: InvoiceDeps = { config, db, renderer: services.renderer, assets: services.assets, snapshots };
  const post = (path: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });
  const load = async (orderId: string) => (await (await fetch(`${base}/api/orders/${orderId}`)).json()).snapshotId as string;
  const files = () => readdirSync(config.invoicesDir);
  const next = () => peekNextNumber(db, '{YYYY}-{NUMBER:4}', new Date(), config.tz).value;
  return { db, config, deps, base, post, load, files, next, close: () => server.close() };
}

test('two concurrent confirms on one snapshot -> one invoice, other gets 409', async () => {
  const t = setup(); const id = await t.load('1000001');
  const rs = await Promise.all([t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null }), t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null })]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  const conflict = await rs.find((r) => r.status === 409)!.json();
  assert.match(conflict.invoiceNumber, /^\d{4}-0001$/);
  assert.equal(listInvoices(t.db).length, 1);
  assert.equal(t.files().length, 1);
  t.close();
});

test('concurrent confirms on two orders -> distinct consecutive numbers', async () => {
  const t = setup(); const [a, b] = [await t.load('1000001'), await t.load('1000002')];
  const rs = await Promise.all([a, b].map((id) => t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null })));
  const nums = (await Promise.all(rs.map((r) => r.json()))).map((j) => j.invoiceNumber).sort();
  const y = year(t.config.tz);
  assert.deepEqual(nums, [`${y}-0001`, `${y}-0002`]);
  assert.equal(t.next(), 3);
  t.close();
});

test('lost counter race -> retries with next number, no leftover temp file', async () => {
  let first = true;
  const t = setup((real) => async (html) => { const pdf = await real(html); if (first) { first = false; setNextValue(t.db, year(t.config.tz), 2); } return pdf; });
  const id = await t.load('1000001');
  const r = await (await t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null })).json();
  assert.match(r.invoiceNumber, /-0002$/);
  assert.equal(t.files().length, 1);
  assert.ok(!t.files()[0].startsWith('.tmp-'));
  t.close();
});

test('final file already exists (e.g. older format with / instead of -) -> 409 before the transaction, nothing written', async () => {
  const t = setup(); const id = await t.load('1000001');
  const final = join(t.config.invoicesDir, `${year(t.config.tz)}-0001.pdf`);
  writeFileSync(final, 'old');
  const r = await t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null });
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /al een PDF met dit factuurnummer/);
  assert.equal(readFileSync(final, 'utf8'), 'old');
  assert.equal(listInvoices(t.db).length, 0);
  assert.deepEqual(t.files(), [`${year(t.config.tz)}-0001.pdf`]);
  assert.equal(t.next(), 1);
  t.close();
});

test('render failure -> no row, no file, counter unchanged', async () => {
  const t = setup(() => async () => { throw new Error('boom'); }); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null });
  assert.equal(r.status, 500);
  assert.deepEqual(await r.json(), { error: 'Er ging iets mis' });
  assert.equal(listInvoices(t.db).length, 0);
  assert.deepEqual(t.files(), []);
  assert.equal(t.next(), 1);
  t.close();
});

test('expired snapshot -> 410, counter unchanged, invoices dir empty', async () => {
  const t = setup();
  const r = await t.post('/api/snapshots/nope/confirm', { shippingCost: null });
  assert.equal(r.status, 410);
  assert.equal((await r.json()).error, 'Deze bestelling is verlopen, laad hem opnieuw');
  assert.equal(t.next(), 1);
  assert.deepEqual(t.files(), []);
  t.close();
});

test('order with nothing shipped -> 422', async () => {
  const t = setup(); const id = await t.load('1000003');
  assert.equal((await t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null })).status, 422);
  assert.equal(t.next(), 1);
  t.close();
});

test('incomplete company settings -> 422 on confirm, preview still works', async () => {
  const t = setup(); saveSettings(t.db, { kvk: '' }); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null });
  assert.equal(r.status, 422);
  assert.match((await r.json()).error, /bedrijfsgegevens/);
  assert.equal((await t.post(`/api/snapshots/${id}/preview`, { shippingCost: null })).status, 200);
  t.close();
});

test('GET /api/orders/" 12ab " -> 400; unknown -> 404 Dutch message; alphanumeric ids accepted', async () => {
  const t = setup();
  for (const id of [' 12ab ', '1234-5678']) {
    const bad = await fetch(`${t.base}/api/orders/${encodeURIComponent(id)}`);
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, 'Ongeldig bestelnummer');
  }
  assert.equal((await fetch(`${t.base}/api/orders/A2K8290LP8`)).status, 404);
  const nf = await fetch(`${t.base}/api/orders/9999999`);
  assert.equal(nf.status, 404);
  assert.equal((await nf.json()).error, 'Bestelling niet gevonden of ouder dan 3 maanden');
  t.close();
});

test('order response and requests carry invoice info', async () => {
  const t = setup(); const id = await t.load('1000001');
  await t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null });
  const o = await (await fetch(`${t.base}/api/orders/1000001`)).json();
  assert.match(o.existingInvoice, /-0001$/);
  assert.equal(o.unshippedCount, 0);
  const reqs = await (await fetch(`${t.base}/api/requests`)).json();
  assert.match(reqs[0].invoiceNumber, /-0001$/);
  t.close();
});

test('requests: one row per order, earliest requestedAt kept', async () => {
  const t = setup();
  const reqs = await (await fetch(`${t.base}/api/requests`)).json();
  assert.deepEqual(reqs.map((r: { orderId: string; requestedAt: string }) => [r.orderId, r.requestedAt]), [['1000001', '2026-11-04T00:00:00Z']]);
  t.close();
});

test('preview does not advance the counter', async () => {
  const t = setup(); const id = await t.load('1000001');
  const r = await t.post(`/api/snapshots/${id}/preview`, { shippingCost: 495 });
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal((await r.arrayBuffer()).byteLength > 1000, true);
  assert.equal(t.next(), 1);
  assert.equal((await t.post(`/api/snapshots/${id}/preview`, { shippingCost: -1 })).status, 400);
  assert.equal((await t.post(`/api/snapshots/${id}/preview`, { shippingCost: 1.5 })).status, 400);
  t.close();
});

test('year rollover: last invoice 2026-0007, confirm on 2027-01-01 -> 2027-0001', async () => {
  const t = setup(); setNextValue(t.db, '2026', 8);
  t.deps.snapshots.get = () => ({ ...orders['1000001'], id: 's', createdAt: 0, thumbnails: {} });
  const r = await confirmInvoice(t.deps, 's', null, new Date('2027-01-01T12:00:00+01:00'));
  assert.equal(r.invoiceNumber, '2027-0001');
  assert.equal(peekNextNumber(t.db, '{YYYY}-{NUMBER:4}', new Date('2026-06-01'), 'Europe/Amsterdam').value, 8);
  t.close();
});

test('stored PDF is byte-identical on re-download; download flag sets attachment', async () => {
  const t = setup(); const id = await t.load('1000001');
  const { invoiceNumber } = await (await t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null })).json();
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
  const { invoiceNumber } = await (await t.post(`/api/snapshots/${id}/confirm`, { shippingCost: null })).json();
  const detail = await (await fetch(`${t.base}/api/invoices/${invoiceNumber}`)).json();
  assert.deepEqual(detail.uploads.map((u: { shipment_id: string; status: string }) => [u.shipment_id, u.status]), [['S1', 'none'], ['S2', 'none']]);
  assert.equal(listUploads(t.db, detail.id).length, 2);
  assert.equal((await (await fetch(`${t.base}/api/invoices`)).json())[0].uploadStatus, 'none');
  t.close();
});

test('manual shipping ignored when snapshot has a bol shipping cost; used otherwise', async () => {
  const t = setup();
  const withBol = await t.load('1000002'), without = await t.load('1000001');
  await t.post(`/api/snapshots/${withBol}/confirm`, { shippingCost: 9999 });
  await t.post(`/api/snapshots/${without}/confirm`, { shippingCost: 495 });
  const rows = listInvoices(t.db).reverse();
  assert.equal(rows[0].total_incl_vat, 1299 + 495); // bol cost 495, not 9999
  assert.equal(rows[0].customer_name, 'Voorbeeld BV');
  assert.equal(rows[1].total_incl_vat, 1299 + 495);
  t.close();
});
