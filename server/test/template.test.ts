import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderInvoiceHtml } from '../src/render/template.ts';
import { computeTotals } from '../src/money.ts';
import { formatEuro } from '../src/format.ts';
import type { Snapshot } from '../src/orders.ts';
import { DEFAULTS, type Settings } from '../src/db.ts';

const settings: Settings = {
  companyName: 'Voorbeeld BV', street: 'Teststraat 1', postalCode: '1234 AB', city: 'Teststad',
  kvk: '12345678', btw: 'NL123456789B01', iban: 'NL00TEST0123456789', email: 'info@example.com',
  extraLines: ['Open ma-vr'], logoFile: null, font: 'inter', customFontFile: null, accentColor: '#1f4e79',
  headerText: 'Header tekst', thankYouText: 'Dank u wel', closingText: 'Groet,',
  signatureName: 'J. Voorbeeld', footerText: 'Footer tekst', platforms: DEFAULTS.platforms,
};
const snap: Snapshot = {
  id: 's1', createdAt: 0, orderId: 'A000TEST', platform: 'bol', rankedAt: '2026-11-01T10:00:00Z', orderDate: '2026-11-01T10:00:00Z', shipmentIds: ['x'], charges: [],
  customer: { name: 'Jan Jansen', street: 'Klantlaan 2', postalCode: '5678 CD', city: "'s-Hertogenbosch", countryCode: 'NL' },
  items: [
    { orderItemId: '1', code: '1111111111111', title: 'Widget Müller', unitPrice: 1000, totalPrice: 3000, quantity: 3, quantityShipped: 2, quantityCancelled: 1, shipDate: '2026-11-03' },
    { orderItemId: '2', code: '2222222222222', title: 'Cancelled thing', unitPrice: 500, totalPrice: 500, quantity: 1, quantityShipped: 0, quantityCancelled: 1 },
  ],
  thumbnails: {},
};
const render = (o: { snapshot?: Partial<Snapshot>; settings?: Partial<Settings>; preview?: boolean; labels?: { order: string; code: string } } = {}) =>
  renderInvoiceHtml({
    snapshot: { ...snap, ...o.snapshot }, settings: { ...settings, ...o.settings }, fontCss: '', logoDataUri: null,
    invoiceNumber: '2026-0001', invoiceDate: new Date('2026-11-05T12:00:00Z'), tz: 'Europe/Amsterdam',
    preview: o.preview ?? false, labels: o.labels ?? { order: 'Bestelnummer bol', code: 'EAN' },
  });

test('escapes customer text', () => {
  const h = render({ snapshot: { customer: { ...snap.customer, name: '<script>x</script> & Co' } } });
  assert.ok(h.includes('&lt;script&gt;') && h.includes('&amp; Co') && !h.includes('<script>x'));
});
test('keeps apostrophes and diacritics readable', () => {
  const h = render();
  assert.ok(h.includes('&#39;s-Hertogenbosch'));
  assert.ok(h.includes('Müller'));
});
test('escapes attribute values', () => {
  const h = render({ snapshot: { thumbnails: { '1': 'data:x" onerror="y' } } });
  assert.ok(h.includes('&quot; onerror=&quot;y') && !h.includes('" onerror="'));
});
test('thumbnail is looked up by order item id', () => {
  const h = render({ snapshot: { thumbnails: { '1': 'data:image/png;base64,AA' } } });
  const rows = h.split('<tr>');
  assert.ok(rows.some((r) => r.includes('data:image/png;base64,AA') && r.includes('Widget')));
  assert.ok(!rows.some((r) => r.includes('data:image/png;base64,AA') && r.includes('Cancelled thing')));
});
test('T.a.v. only with company and a contact name', () => {
  assert.ok(!render().includes('T.a.v.'));
  assert.ok(!render({ snapshot: { customer: { ...snap.customer, company: 'Klant BV', name: '' } } }).includes('T.a.v.'));
  const h = render({ snapshot: { customer: { ...snap.customer, company: 'Klant BV', vatNumber: 'NL999' } } });
  assert.ok(h.includes('Klant BV') && h.includes('BTW: NL999') && h.includes('T.a.v. Jan Jansen'));
});
test('only shipped quantities listed; cancelled items absent', () => {
  const h = render();
  assert.ok(!h.includes('Cancelled thing') && h.includes('Widget Müller'));
  assert.ok(h.includes(formatEuro(2000)));
});
test('totals match computeTotals', () => {
  const h = render();
  const t = computeTotals([{ quantity: 2, unitPrice: 1000 }]);
  for (const c of [t.subtotal, t.vat, t.total]) assert.ok(h.includes(formatEuro(c)));
});
test('preview flag adds VOORBEELD, final does not', () => {
  assert.ok(render({ preview: true }).includes('VOORBEELD'));
  assert.ok(!render().includes('VOORBEELD'));
});
test('empty company fields produce no empty lines/labels', () => {
  const h = render({ settings: { kvk: '', btw: '', iban: '', email: '', extraLines: [] } });
  for (const l of ['KVK', 'BTW:', 'IBAN']) assert.ok(!h.includes(l), l);
  assert.ok(render().includes('KVK: 12345678'));
});
test('bad accent colour falls back to default', () => {
  assert.ok(!render({ settings: { accentColor: 'red;}</style>' } }).includes('red;}'));
  assert.ok(render({ settings: { accentColor: '#aabbcc' } }).includes('#aabbcc'));
});
test('same input → identical output', () => assert.equal(render(), render()));
test('discounted item: paid unit price, line total from totalPrice, incl. korting note', () => {
  const items = [{ ...snap.items[0], totalPrice: 2500 }]; // 3 ordered for 25,00; 2 shipped
  const h = render({ snapshot: { items } });
  assert.ok(h.includes('incl. korting'));
  assert.ok(h.includes(formatEuro(1667)) && h.includes(formatEuro(834)));
  assert.ok(!render().includes('incl. korting'));
});

test('customer reference shown in meta only when bol gives one', () => {
  assert.match(render({ snapshot: { customer: { ...snap.customer, orderReference: 'PO-<1>' } } }), /<dt>Uw referentie<\/dt><dd>PO-&lt;1&gt;<\/dd>/);
  assert.ok(!render().includes('Uw referentie'));
});

test('charge rows follow the items', () => {
  const h = render({ snapshot: { charges: [{ label: 'Verzendkosten', amount: 495 }] } });
  const rows = h.split('<tr>');
  const last = rows.findIndex((r) => r.includes('Widget'));
  const charge = rows.findIndex((r) => r.includes('Verzendkosten') && r.includes(formatEuro(495)));
  assert.ok(last >= 0 && charge > last);
  assert.ok(h.includes(`<td class="n">${formatEuro(2000 + 495)}</td>`));
});
test('outsideVat charge is a totals row after Btw, not an items row, and counts in the grand total', () => {
  const h = render({ snapshot: { charges: [{ label: 'DHL (onverzekerd)', amount: 595, outsideVat: true }] } });
  const [items, totals] = h.split('<table class="totals">');
  assert.ok(!items.includes('DHL'));
  assert.ok(totals.indexOf('Btw') >= 0 && totals.indexOf('DHL (onverzekerd)') > totals.indexOf('Btw'));
  assert.ok(totals.indexOf('DHL (onverzekerd)') < totals.indexOf('class="grand"'));
  assert.ok(totals.includes(formatEuro(2000 + 595)));
});
test('labels come from the platform', () => {
  const h = render({ labels: { order: 'Bestelnummer webshop', code: 'Artikelcode' } });
  assert.ok(h.includes('Bestelnummer webshop') && h.includes('Artikelcode') && !h.includes('Bestelnummer bol'));
});

test('payment line follows the order platform', () => {
  assert.match(render().toString(), /Betaald via bol\.com/);
  const woo = render({ snapshot: { platform: 'woo' } });
  assert.match(woo, /Betaald via de webshop/);
  assert.doesNotMatch(woo, /Betaald via bol\.com/);
});

test('{METHOD} in the payment line is the order payment method, or de webshop', () => {
  const line = (paymentMethod?: string) => render({ snapshot: { platform: 'woo', paymentMethod }, settings: { platforms: { ...DEFAULTS.platforms, woo: { ...DEFAULTS.platforms.woo, paymentLine: 'Betaald via {METHOD}' } } } });
  assert.match(line('iDEAL'), /Betaald via iDEAL/);
  assert.match(line(), /Betaald via de webshop/);
  assert.match(line('Pay $$ $&'), /Betaald via Pay \$\$ \$&amp;/);
  assert.match(render(), /Betaald via bol\.com/);
});

const cellCounts = (h: string) =>
  h.split('<table class="items">')[1].split('</table>')[0].split('<tr>').slice(1).map((r) => r.match(/<t[dh][\s>]/g)!.length);
test('code column is dropped when no item has a code, charge rows included', () => {
  const items = snap.items.map((it) => ({ ...it, code: '' }));
  const h = render({ snapshot: { items, charges: [{ label: 'Verzendkosten', amount: 495 }] } });
  assert.ok(!h.includes('<th>EAN</th>') && !h.includes('1111111111111'));
  assert.deepEqual(cellCounts(h), [5, 5, 5]);
});
test('code column is kept when an item has a code', () => {
  const h = render();
  assert.ok(h.includes('<th>EAN</th>') && h.includes('<td>1111111111111</td>'));
  assert.deepEqual(cellCounts(h), [6, 6]);
});
