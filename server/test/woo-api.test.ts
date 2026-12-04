import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNPAID_STATUSES, WooApi, normalizeWooOrderId } from '../src/woo/api.ts';
import { WooClient, WooError } from '../src/woo/client.ts';
import { invoiceableItems } from '../src/orders.ts';
import { invoiceTotals } from '../src/money.ts';
import { apiErrorHandler } from '../src/http/errors.ts';
import { NothingToInvoiceError } from '../src/invoices.ts';
import { fx } from './fixtures.ts';

type Page = (query: Record<string, string>) => { json: unknown; totalPages: number };
// a route is a fixed JSON body (one page) or a function of the query
function fake(routes: Record<string, unknown>) {
  const calls: { path: string; query?: Record<string, string> }[] = [];
  const client = {
    getJson: async (path: string, query?: Record<string, string>) => {
      calls.push({ path, query });
      if (!(path in routes)) throw new Error(`unrouted ${path}`);
      const v = routes[path];
      return typeof v === 'function' ? (v as Page)(query ?? {}) : { json: v, totalPages: 1 };
    },
  } as unknown as WooClient;
  return { api: new WooApi(client, 'Europe/Amsterdam'), calls };
}

test('maps a paid order with shipping', async () => {
  const { api } = fake({ '/orders/1234': fx('woo-order') });
  const o = await api.getOrder('1234');
  assert.equal(o.platform, 'woo');
  assert.equal(o.orderId, '1234');
  assert.equal(o.orderDate, '2026-11-20T09:15:00Z');
  assert.equal(o.rankedAt, '2026-11-20T09:16:00Z');
  assert.deepEqual(o.items, [{ orderItemId: '101', code: '8712345678901', title: 'Voorbeeld product', unitPrice: 2495, totalPrice: 7485,
    quantity: 3, quantityShipped: 3, quantityCancelled: 0, shipDate: '2026-11-24',
    image: { key: 'woo-p501', url: 'https://shop.example.com/wp-content/uploads/voorbeeld.jpg' } }]);
  assert.deepEqual(o.customer, { name: 'Jan Jansen', company: 'Voorbeeld BV', street: 'Voorbeeldstraat 12 A', postalCode: '1234 AB', city: 'Amsterdam', countryCode: 'NL' });
  assert.deepEqual(o.charges, [{ label: 'PostNL', amount: 495, outsideVat: true }]);
  assert.deepEqual(o.shipmentIds, []);
  const variation = { ...fx('woo-order'), line_items: [{ ...fx('woo-order').line_items[0], variation_id: 777 }] };
  assert.equal((await fake({ '/orders/1234': variation }).api.getOrder('1234')).items[0].image?.key, 'woo-v777');
  assert.equal(invoiceTotals(invoiceableItems(o), o.charges).total, 7980);
});

test('refunded item is left off and an amount-only refund becomes a line', async () => {
  const { api } = fake({ '/orders/1235': fx('woo-order-refunded'), '/orders/1235/refunds': fx('woo-refunds') });
  const o = await api.getOrder('1235');
  const a = o.items.find((i) => i.orderItemId === '111')!;
  assert.equal(a.code, 'VB-001'); // no global_unique_id: falls back to sku
  assert.equal(a.quantityShipped, 1);
  assert.equal(a.quantityCancelled, 1);
  assert.equal(o.items.find((i) => i.orderItemId === '112')!.quantityShipped, 1);
  assert.deepEqual(o.charges, [{ label: 'PostNL', amount: 495, outsideVat: true }, { label: 'Terugbetaling', amount: -200 }]);
  assert.equal(invoiceTotals(invoiceableItems(o), o.charges).total, 6735 - 2495 - 200);
});

test('a unit refunded below its value becomes a positive correction', async () => {
  const order = { ...fx('woo-order-refunded'), refunds: [{ id: 901, reason: 'Retour', total: '-14.95' }] };
  const refund = { ...fx('woo-refunds')[1], amount: '14.95' }; // one unit of line 111 (24.95) refunded for 10.00 less
  const { api } = fake({ '/orders/1235': order, '/orders/1235/refunds': [refund] });
  const o = await api.getOrder('1235');
  assert.equal(o.items.find((i) => i.orderItemId === '111')!.quantityShipped, 1);
  assert.deepEqual(o.charges, [{ label: 'PostNL', amount: 495, outsideVat: true }, { label: 'Correctie terugbetaling', amount: 1000 }]);
  assert.equal(invoiceTotals(invoiceableItems(o), o.charges).total, 6735 - 1495);
});

test('a refunded unit of an uneven line keeps the invoice at what was paid', async () => {
  const line = { ...fx('woo-order').line_items[0], quantity: 2, total: '8.27', total_tax: '1.74' }; // 10.01 for 2 units
  const order = { ...fx('woo-order'), line_items: [line], total: '14.96', refunds: [{ id: 901, total: '-5.00' }] };
  const refund = { ...fx('woo-refunds')[1], amount: '5.00',
    line_items: [{ ...fx('woo-refunds')[1].line_items[0], meta_data: [{ id: 1, key: '_refunded_item_id', value: '101' }] }] };
  const { api } = fake({ '/orders/1234': order, '/orders/1234/refunds': [refund] });
  const o = await api.getOrder('1234');
  assert.equal(invoiceTotals(invoiceableItems(o), o.charges).total, 1496 - 500);
});

test('a shipping-only refund stays outside the VAT, next to the shipping', async () => {
  const order = { ...fx('woo-order'), refunds: [{ id: 903, total: '-4.95' }] };
  const refund = { ...fx('woo-refunds')[0], amount: '4.95', shipping_lines: [{ id: 1, total: '-4.09', total_tax: '-0.86' }] };
  const { api } = fake({ '/orders/1234': order, '/orders/1234/refunds': [refund] });
  const o = await api.getOrder('1234');
  assert.equal(o.items[0].quantityShipped, 3);
  assert.deepEqual(o.charges, [{ label: 'PostNL', amount: 495, outsideVat: true },
    { label: 'Terugbetaling verzendkosten', amount: -495, outsideVat: true }]);
  const t = invoiceTotals(invoiceableItems(o), o.charges);
  assert.equal(t.subtotal + t.vat, 7485);
  assert.equal(t.total, 7980 - 495);
});

test('a refund of shipping plus an extra amount is split; without refund shipping lines the shipping part is capped by the shipping', async () => {
  const order = { ...fx('woo-order'), refunds: [{ id: 903, total: '-6.95' }] };
  const exact = { ...fx('woo-refunds')[0], amount: '6.95', shipping_lines: [{ id: 1, total: '-4.09', total_tax: '-0.86', taxes: [{ id: 1, total: '', subtotal: '' }] }] };
  const { shipping_lines: _, ...bare } = exact; // refund data without shipping lines: min(rest, shipping)
  for (const refund of [exact, bare]) {
    const o = await fake({ '/orders/1234': order, '/orders/1234/refunds': [refund] }).api.getOrder('1234');
    assert.deepEqual(o.charges, [{ label: 'PostNL', amount: 495, outsideVat: true },
      { label: 'Terugbetaling verzendkosten', amount: -495, outsideVat: true }, { label: 'Terugbetaling', amount: -200 }]);
    assert.equal(invoiceTotals(invoiceableItems(o), o.charges).total, 7980 - 695);
  }
});

test('a paid order in a custom status with free local pickup', async () => {
  const o = await fake({ '/orders/1240': fx('woo-order-pickup') }).api.getOrder('1240');
  assert.deepEqual(o.charges, []);
  assert.equal(o.items[0].code, '8712345678918');
  assert.equal(o.items[0].shipDate, undefined);
  assert.equal(invoiceTotals(invoiceableItems(o), o.charges).total, 3995);
});

test('a fully refunded order has nothing to invoice and is refused in Woo words', async () => {
  const order = { ...fx('woo-order'), status: 'refunded', refunds: [{ id: 904, total: '-79.80' }] };
  const refund = { ...fx('woo-refunds')[1], amount: '79.80',
    line_items: [{ ...fx('woo-refunds')[1].line_items[0], quantity: -3, meta_data: [{ id: 1, key: '_refunded_item_id', value: '101' }] }] };
  const { api } = fake({ '/orders/1234': order, '/orders/1234/refunds': [refund] });
  const o = await api.getOrder('1234');
  assert.deepEqual(invoiceableItems(o), []);
  const out: [number, unknown][] = [];
  const res = { status: (c: number) => ({ json: (b: unknown) => out.push([c, b]) }) } as any;
  apiErrorHandler(new NothingToInvoiceError(o.platform), {} as any, res, () => {});
  apiErrorHandler(new NothingToInvoiceError('bol'), {} as any, res, () => {});
  assert.deepEqual(out, [[422, { error: 'Er valt niets te factureren: alles is terugbetaald' }], [422, { error: 'Er is nog niets verzonden om te factureren' }]]);
});

test('an order whose total does not match its lines is refused', async () => {
  const { api } = fake({ '/orders/1234': { ...fx('woo-order'), total: '79.81' } });
  await assert.rejects(api.getOrder('1234'), (e: unknown) => e instanceof WooError && e.status === 422
    && e.message === 'Het totaal van deze bestelling klopt niet met de regels; bolwerken kan deze bestelling nog niet factureren');
});

test('refunds are not fetched when there are none', async () => {
  const { api, calls } = fake({ '/orders/1234': fx('woo-order') });
  await api.getOrder('1234');
  assert.deepEqual(calls.map((c) => c.path), ['/orders/1234']);
});

test('order number input', () => {
  assert.equal(normalizeWooOrderId('#1234 '), '1234');
  assert.equal(normalizeWooOrderId(' 12 34'), '1234');
  assert.equal(normalizeWooOrderId('abc'), null);
  assert.equal(normalizeWooOrderId('##1'), null);
  assert.equal(normalizeWooOrderId(''), null);
  assert.equal(normalizeWooOrderId('12345678901'), null);
  assert.equal(normalizeWooOrderId('#0123'), '123');
  assert.equal(normalizeWooOrderId('0'), null);
  assert.equal(normalizeWooOrderId('000'), null);
});

test('an order without tax lines is accepted', async () => {
  const { api } = fake({ '/orders/1234': { ...fx('woo-order'), tax_lines: [] } });
  assert.equal((await api.getOrder('1234')).orderId, '1234');
});

test('unpaid, fee and mismatched orders are refused', async () => {
  const refused = async (order: unknown, id: string, status: number, message?: string) => {
    const { api } = fake({ [`/orders/${id}`]: order });
    await assert.rejects(api.getOrder(id), (e: unknown) => e instanceof WooError && e.status === status && (!message || e.message === message));
  };
  for (const status of UNPAID_STATUSES) {
    await refused({ ...fx('woo-order'), status }, '1234', 409, 'Deze bestelling is nog niet betaald');
  }
  await refused({ ...fx('woo-order'), date_paid_gmt: null }, '1234', 409, 'Deze bestelling is nog niet betaald');
  await refused(fx('woo-order-fee'), '1236', 422, 'Deze bestelling heeft extra kosten of een kortingscode; die kan bolwerken nog niet op een factuur zetten');
  await refused({ ...fx('woo-order'), coupon_lines: [{ id: 1, code: 'korting10' }] }, '1234', 422);
  await refused({ ...fx('woo-order'), tax_lines: [{ ...fx('woo-order').tax_lines[0], rate_percent: 9 }] }, '1234', 422,
    'Deze bestelling heeft een ander btw-tarief dan 21%; die kan bolwerken nog niet factureren');
  await refused({ ...fx('woo-order'), number: '9999' }, '1234', 409, 'Dit bestelnummer hoort bij een andere bestelling in de webshop');
});

function wooClient(reply: () => Response) {
  const calls: string[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push(String(url));
    assert.equal((init.headers as Record<string, string>).Authorization, `Basic ${Buffer.from('ck_x:cs_y').toString('base64')}`);
    return reply();
  }) as unknown as typeof globalThis.fetch;
  return { client: new WooClient({ url: 'https://shop.example.com', key: 'ck_x', secret: 'cs_y', fetch, sleep: async () => {} }), calls };
}

test('client reads JSON and the page count', async () => {
  const { client, calls } = wooClient(() => Response.json([{ id: 1 }], { headers: { 'X-WP-TotalPages': '3' } }));
  assert.deepEqual(await client.getJson('/orders', { page: '2' }), { json: [{ id: 1 }], totalPages: 3 });
  assert.deepEqual(calls, ['https://shop.example.com/wp-json/wc/v3/orders?page=2']);
});

test('client errors are Dutch', async () => {
  const fails = async (reply: () => Response, status: number, message: string) => {
    await assert.rejects(wooClient(reply).client.getJson('/orders/1'), (e: unknown) => e instanceof WooError && e.status === status && e.message === message);
  };
  await fails(() => new Response('{}', { status: 401 }), 502, 'De webshop weigert de API-sleutels');
  await fails(() => new Response('{}', { status: 403 }), 502, 'De webshop weigert de API-sleutels');
  await fails(() => Response.json({ code: 'woocommerce_rest_shop_order_invalid_id' }, { status: 404 }), 404, 'Bestelling niet gevonden in de webshop');
  await fails(() => Response.json({ code: 'rest_no_route' }, { status: 404 }), 502, 'De webshop-API is niet gevonden; controleer WOO_URL');
  await fails(() => new Response('<html>Not found</html>', { status: 404 }), 502, 'De webshop-API is niet gevonden; controleer WOO_URL');
  await fails(() => new Response('{}', { status: 500 }), 502, 'De webshop gaf een fout (500)');
  await fails(() => { throw new TypeError('fetch failed'); }, 502, 'De webshop is niet bereikbaar');
});

test('paid order list pages through results', async () => {
  const pages: Record<string, unknown[]> = {
    '1': [{ id: 10, status: 'delivered', date_paid_gmt: '2026-12-01T08:00:00' }, { id: 11, status: 'processing', date_paid_gmt: null },
      { id: 13, status: 'cancelled', date_paid_gmt: '2026-12-01T09:00:00' }],
    '2': [{ id: 12, status: 'refunded', date_paid_gmt: '2026-12-02T09:30:00' }],
  };
  const { api, calls } = fake({ '/orders': (q: Record<string, string>) => ({ json: pages[q.page!], totalPages: 2 }) });
  assert.deepEqual(await api.listPaidOrdersModifiedAfter('2026-11-30T00:00:00Z'), [
    { orderId: '10', rankedAt: '2026-12-01T08:00:00Z' }, { orderId: '12', rankedAt: '2026-12-02T09:30:00Z' }]);
  assert.deepEqual(calls.map((c) => c.query), ['1', '2'].map((page) => ({ _fields: 'id,status,date_paid_gmt', modified_after: '2026-11-30T00:00:00Z', dates_are_gmt: 'true',
    status: 'any', per_page: '100', page })));
});

const wooOrder = (patch: Record<string, unknown>) => fake({ '/orders/1234': { ...fx('woo-order'), ...patch } }).api.getOrder('1234');
const tracking = (...items: unknown[]) => [{ id: 2, key: '_wc_shipment_tracking_items', value: items }];

test('the shipping charge is labelled with the shop shipping method, falling back to Verzendkosten', async () => {
  const line = (method_title: string) => ({ id: 1, method_title, method_id: 'flat_rate', total: '4.09', total_tax: '0.86' });
  assert.equal((await wooOrder({ shipping_lines: [line(' PostNL '), line('Afhalen'), line(' ')] })).charges[0].label, 'PostNL, Afhalen');
  assert.equal((await wooOrder({ shipping_lines: [] })).charges[0].label, 'Verzendkosten');
  assert.equal((await wooOrder({ shipping_lines: [line('  ')] })).charges[0].label, 'Verzendkosten');
});

test('payment method title is mapped, trimmed, and omitted when empty', async () => {
  assert.equal((await wooOrder({ payment_method_title: ' Creditcard ' })).paymentMethod, 'Creditcard');
  assert.ok(!('paymentMethod' in await wooOrder({ payment_method_title: ' ' })));
  assert.ok(!('paymentMethod' in await wooOrder({ payment_method_title: undefined })));
});

test('ship date is the latest tracking date_shipped, else the completed date; malformed entries are ignored', async () => {
  const dates = async (patch: Record<string, unknown>) => (await wooOrder(patch)).items.map((i) => i.shipDate);
  assert.deepEqual(await dates({}), ['2026-11-24']); // fixture: two entries out of order; the latest beats date_completed
  assert.deepEqual(await dates({ meta_data: [] }), ['2026-11-22']);
  assert.deepEqual(await dates({ meta_data: tracking({ date_shipped: '1795255200' }, { date_shipped: 'x' }, { date_shipped: '' }, {}, null, { date_shipped: '0' }) }), ['2026-11-21']);
  assert.deepEqual(await dates({ meta_data: tracking({ date_shipped: 'x' }) }), ['2026-11-22']);
  assert.deepEqual(await dates({ meta_data: [{ id: 2, key: '_wc_shipment_tracking_items', value: 'oops' }] }), ['2026-11-22']);
});

test('huge or non-string date_shipped values are ignored, not fatal', async () => {
  const dates = async (...items: unknown[]) => (await wooOrder({ meta_data: tracking(...items) })).items[0].shipDate;
  assert.equal(await dates({ date_shipped: '99999999999999' }, { date_shipped: '1e20' }, { date_shipped: true }, { date_shipped: 1795255200 }), '2026-11-22');
  assert.equal(await dates({ date_shipped: '99999999999999' }, { date_shipped: '1795255200' }), '2026-11-21');
});

test('HTML entities in shop titles are decoded', async () => {
  const o = await wooOrder({ payment_method_title: 'Pay &amp;lt; &quot;x&quot; it&#039;s', shipping_lines: [{ id: 1, method_title: 'DHL &amp; PostNL' }] });
  assert.equal(o.charges[0].label, 'DHL & PostNL');
  assert.equal(o.paymentMethod, 'Pay &lt; "x" it\'s');
});
