import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp, type Services } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { localDate } from '../src/format.ts';
import { SnapshotStore } from '../src/snapshots.ts';
import { createVintedPlatform, VintedNotFoundError } from '../src/vinted/platform.ts';

const config = loadConfig({ VINTED_ENABLED: 'true' });
const db = openDb(':memory:');
const vinted = createVintedPlatform({ db });
const server = createApp({ config, db, platforms: { vinted }, snapshots: new SnapshotStore() } as unknown as Services & { config: typeof config; db: typeof db }).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());

const form = (over: object = {}) => ({ orderId: '123', orderDate: '2026-12-01',
  customer: { name: 'Jan Jansen', street: 'Voorbeeldstraat 1', postalCode: '1234 AB', city: 'Amsterdam', countryCode: 'NL' },
  items: [{ title: 'Jas', quantity: 2, totalPrice: 2001 }], shipping: 395, ...over });
const post = (body: unknown) => fetch(`${base}/api/vinted/orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });

test('valid post is stored and mapped', async () => {
  const r = await post(form());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { orderId: '123' });
  const o = await vinted.getOrder('123');
  assert.equal(o.orderDate, '2026-12-01T12:00:00Z');
  assert.equal(o.rankedAt, '2026-12-01T12:00:00Z');
  assert.deepEqual(o.items, [{ orderItemId: '0', code: '', title: 'Jas', unitPrice: 1001, totalPrice: 2001, quantity: 2, quantityShipped: 2, quantityCancelled: 0, shipDate: '2026-12-01' }]);
  assert.deepEqual(o.charges, [{ label: 'Verzendkosten', amount: 395, outsideVat: true }]);
});

test('invalid forms -> 400', async () => {
  const tomorrow = localDate(new Date(Date.now() + 86_400_000 * 1.5).toISOString(), config.tz);
  const bad = [form({ customer: { ...form().customer, name: '' } }), form({ items: [{ title: 'a', quantity: 0, totalPrice: 1 }] }),
    form({ items: [{ title: 'a', quantity: 1, totalPrice: -1 }] }), form({ items: [] }), form({ shipping: -1 }),
    form({ orderDate: '2026-02-30' }), form({ orderDate: tomorrow }), form({ orderId: 'abc' }),
    form({ customer: { ...form().customer, countryCode: 'NLD' } }), form({ customer: { ...form().customer, countryCode: '1A' } })];
  for (const b of bad) assert.equal((await post(b)).status, 400, JSON.stringify(b));
});

test('re-post before confirm overwrites; after invoice -> 409', async () => {
  assert.equal((await post(form({ orderId: '77', orderDate: '2026-11-01' }))).status, 200);
  assert.equal((await post(form({ orderId: '77', orderDate: '2026-11-02', shipping: 0 }))).status, 200);
  const o = await vinted.getOrder('77');
  assert.equal(o.orderDate, '2026-11-02T12:00:00Z');
  assert.deepEqual(o.charges, []);
  db.prepare("INSERT INTO invoices (platform, invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES ('vinted','V1','77','x',1,'2026-11-02')").run();
  const r = await post(form({ orderId: '77' }));
  assert.equal(r.status, 409);
  assert.deepEqual(await r.json(), { error: 'Voor deze bestelling is al een factuur gemaakt' });
});

test('unknown order is not found', async () => {
  await assert.rejects(vinted.getOrder('999'), VintedNotFoundError);
});

test('GET order: 200 for a posted order, 404 for an unknown one', async () => {
  const ok = await fetch(`${base}/api/vinted/orders/123`);
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as { order: { orderId: string } }).order.orderId, '123');
  const miss = await fetch(`${base}/api/vinted/orders/999`);
  assert.equal(miss.status, 404);
  assert.deepEqual(await miss.json(), { error: 'Deze Vinted-bestelling is niet gevonden' });
});
