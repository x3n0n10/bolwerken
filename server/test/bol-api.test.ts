import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BolApi } from '../src/bol/api.ts';
import { invoiceableItems, latestShipDate } from '../src/orders.ts';
import type { BolClient } from '../src/bol/client.ts';

import { fx } from './fixtures.ts';
type Init = { query: Record<string, string>; body?: FormData; contentType?: string };
type Handler = (init: Init) => unknown;
function fake(routes: Record<string, unknown | Handler>) {
  const calls: { method: string; path: string; init?: Init }[] = [];
  const request = async (method: string, path: string, init?: Init) => {
    calls.push({ method, path, init });
    const k = `${method} ${path}`;
    if (!(k in routes)) throw new Error(`unrouted ${k}`);
    const v = routes[k];
    return { status: 200, json: typeof v === 'function' ? (v as Handler)(init ?? { query: {} }) : v };
  };
  const client = { request, requestJson: async (...a: Parameters<typeof request>) => (await request(...a)).json } as unknown as BolClient;
  return { api: new BolApi(client), calls };
}
const noShip = { shipments: [] };

test('shipDate uses the configured timezone', async () => {
  const { api } = fake({ 'GET /retailer/orders/1000001': fx('order-single'),
    'GET /retailer/shipments': { shipments: [{ shipmentId: 'S1', shipmentDateTime: '2026-11-04T23:30:00Z', shipmentItems: [{ orderItemId: 'OI1' }] }] } });
  assert.equal((await api.getOrder('1000001')).items[0]!.shipDate, '2026-11-05');
});

test('single order maps item, customer, shipmentIds', async () => {
  const { api } = fake({ 'GET /retailer/orders/1000001': fx('order-single'),
    'GET /retailer/shipments': { shipments: [{ shipmentId: 'S1', shipmentDateTime: '2026-11-02T08:00:00+01:00', shipmentItems: [{ orderItemId: 'OI1' }] }] } });
  const o = await api.getOrder('1000001');
  assert.equal(o.items.length, 1);
  assert.deepEqual(o.items[0], { orderItemId: 'OI1', code: '8712345678901', title: 'Voorbeeld product', unitPrice: 1299, totalPrice: 2398,
    quantity: 2, quantityShipped: 2, quantityCancelled: 0, shipDate: '2026-11-02' });
  assert.deepEqual(o.customer, { name: 'Jan Jansen', street: 'Voorbeeldstraat 12 A', postalCode: '1234AB', city: 'Amsterdam', countryCode: 'NL' });
  assert.deepEqual(o.shipmentIds, ['S1']);
  assert.equal(o.orderDate, '2026-11-01T10:15:00+01:00');
});

test('partial order: only shipped items invoiceable, latest ship date', async () => {
  const { api } = fake({ 'GET /retailer/orders/1000003': fx('order-partial'), 'GET /retailer/shipments': fx('shipments') });
  const o = await api.getOrder('1000003');
  const items = invoiceableItems(o);
  assert.deepEqual(items.map((i) => i.orderItemId), ['OI1', 'OI4']);
  assert.equal(latestShipDate(items), '2026-11-06');
  assert.equal(latestShipDate([]), undefined);
});

test('business order sets company and vatNumber', async () => {
  const { api } = fake({ 'GET /retailer/orders/1000002': fx('order-business'), 'GET /retailer/shipments': noShip });
  const c = (await api.getOrder('1000002')).customer;
  assert.equal(c.company, 'Voorbeeld BV');
  assert.equal(c.vatNumber, 'NL000000000B01');
  assert.equal(c.orderReference, 'PO-4711');
});

test('customer reference equal to the bol order number is dropped', async () => {
  const o = fx('order-business');
  const { api } = fake({ 'GET /retailer/orders/1000002': { ...o, billingDetails: { ...o.billingDetails, orderReference: ' 1000 002 ' } }, 'GET /retailer/shipments': noShip });
  assert.equal((await api.getOrder('1000002')).customer.orderReference, undefined);
});

test('falls back to shipmentDetails without billingDetails', async () => {
  const { api } = fake({ 'GET /retailer/orders/1000003': fx('order-partial'), 'GET /retailer/shipments': noShip });
  const c = (await api.getOrder('1000003')).customer;
  assert.equal(c.name, 'Anna de Vries');
  assert.equal(c.city, 'Groningen');
});

test('invoice requests cached 60s unless refresh', async () => {
  const { api, calls } = fake({ 'GET /retailer/shipments/invoices/requests': (i: Init) => (i.query.page === '1' ? fx('invoice-requests') : {}) });
  const r = await api.listInvoiceRequests();
  assert.deepEqual(calls[0].init!.query, { state: 'OPEN', page: '1' });
  assert.deepEqual(r, [{ orderId: '1000003', shipmentId: 'S1', requestedAt: '2026-11-05T10:00:00+01:00', status: 'OPEN' }]);
  await api.listInvoiceRequests();
  assert.equal(calls.length, 2); // page 1 plus the empty page 2
  await api.listInvoiceRequests({ refresh: true });
  assert.equal(calls.length, 4);
});

test('concurrent invoice request calls share one fetch; earliest transition wins', async () => {
  const { api, calls } = fake({ 'GET /retailer/shipments/invoices/requests': (i: Init) => (i.query.page !== '1' ? {} : { invoiceRequests: [
    { shipmentId: 'S1', orderId: 'O', status: 'OPEN', statusTransitions: [
      { status: 'OPEN', statusDateTime: '2026-11-07T10:00:00+01:00' }, { status: 'X', statusDateTime: '2026-11-05T10:00:00+01:00' }] }] }) });
  const [a, b] = await Promise.all([api.listInvoiceRequests(), api.listInvoiceRequests()]);
  assert.equal(calls.length, 2);
  assert.equal(a, b);
  assert.equal(a[0]!.requestedAt, '2026-11-05T10:00:00+01:00');
});

test('invoice requests follow pages until empty', async () => {
  const row = (n: string) => ({ shipmentId: n, orderId: 'O' + n, status: 'OPEN' });
  const { api, calls } = fake({ 'GET /retailer/shipments/invoices/requests': (i: Init) =>
    ({ invoiceRequests: [[row('A')], [row('B')]][Number(i.query.page) - 1] ?? [] }) });
  assert.deepEqual((await api.listInvoiceRequests()).map((x) => x.shipmentId), ['A', 'B']);
  assert.equal(calls.length, 3);
});

test('item split over shipments gets the latest date; missing product tolerated', async () => {
  const o = fx('order-single');
  delete o.orderItems[0].product;
  const { api } = fake({ 'GET /retailer/orders/1000001': o, 'GET /retailer/shipments': { shipments: [
    { shipmentId: 'S1', shipmentDateTime: '2026-11-09T12:00:00Z', shipmentItems: [{ orderItemId: 'OI1' }] },
    { shipmentId: 'S2', shipmentDateTime: '2026-11-03T12:00:00Z', shipmentItems: [{ orderItemId: 'OI1' }] }] } });
  const i = (await api.getOrder('1000001')).items[0]!;
  assert.equal(i.shipDate, '2026-11-09');
  assert.equal(i.code, '');
});

test('getPrimaryImageUrl: url or null', async () => {
  const a = fake({ 'GET /retailer/products/8712345678901/assets': { assets: [{ usage: 'PRIMARY', variants: [{ size: 'medium', url: 'https://example.com/a.jpg' }] }] } });
  assert.equal(await a.api.getPrimaryImageUrl('8712345678901'), 'https://example.com/a.jpg');
  assert.deepEqual(a.calls[0].init!.query, { usage: 'PRIMARY' });
  const b = fake({ 'GET /retailer/products/8712345678901/assets': { assets: [] } });
  assert.equal(await b.api.getPrimaryImageUrl('8712345678901'), null);
});

test('uploadInvoice sends multipart POST and returns process status id', async () => {
  const { api, calls } = fake({ 'POST /retailer/shipments/invoices/S1': { processStatusId: 'P9', status: 'PENDING' } });
  assert.equal(await api.uploadInvoice('S1', Buffer.from('%PDF-x')), 'P9');
  const body = calls[0].init!.body!;
  assert.ok(body instanceof FormData);
  assert.equal((body.get('invoice') as File).type, 'application/pdf');
  assert.equal(calls[0].init!.contentType, undefined);
});

test('getProcessStatus maps statuses', async () => {
  for (const [s, want] of [['PENDING', 'pending'], ['SUCCESS', 'success'], ['FAILURE', 'failure'], ['TIMEOUT', 'failure']]) {
    const { api } = fake({ 'GET /shared/process-status/P1': { status: s } });
    assert.equal(await api.getProcessStatus('P1'), want);
  }
});

test('listOrdersChangedOn sends status/fulfilment/day and pages', async () => {
  const page = (n: number) => ({ orders: Array.from({ length: n }, (_, i) => ({ orderId: `O${n}-${i}`, orderPlacedDateTime: '2026-11-30T10:00:00+01:00' })) });
  const { api, calls } = fake({ 'GET /retailer/orders': (init: Init) => init.query.page === '1' ? page(50) : page(3) });
  const all = await api.listOrdersChangedOn('2026-11-30');
  assert.equal(all.length, 53);
  assert.deepEqual(all[0], { orderId: 'O50-0', placedAt: '2026-11-30T10:00:00+01:00' });
  assert.deepEqual(calls[0]!.init!.query, { status: 'ALL', 'fulfilment-method': 'ALL', 'latest-change-date': '2026-11-30', page: '1' });
  const empty = fake({ 'GET /retailer/orders': {} });
  assert.deepEqual(await empty.api.listOrdersChangedOn('2026-11-30'), []);
});
