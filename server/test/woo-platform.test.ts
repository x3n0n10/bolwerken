import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssetCache } from '../src/assets.ts';
import { loadConfig } from '../src/config.ts';
import { openDb, saveSettings, type Db } from '../src/db.ts';
import { confirmInvoice } from '../src/invoices.ts';
import { getMeta, numberingState, setMeta, orderSequence } from '../src/orderIndex.ts';
import type { OrderData } from '../src/orders.ts';
import { SnapshotStore } from '../src/snapshots.ts';
import { createWooPlatform } from '../src/woo/platform.ts';

const TZ = 'Europe/Amsterdam';
type Paid = { orderId: string; rankedAt: string };

function setup(now = '2026-12-06T12:00:00Z') {
  const db = openDb(':memory:');
  const paid: Paid[] = [];
  const calls: string[] = [];
  const api = {
    fail: false,
    getOrder: async (): Promise<OrderData> => { throw new Error('unused'); },
    listPaidOrdersModifiedAfter: async (iso: string) => { calls.push(iso); if (api.fail) throw new Error('down'); return [...paid]; },
  };
  const woo = createWooPlatform({ db, api, thumbs: { get: async () => null }, tz: TZ, now: () => new Date(now) });
  return { db, api, paid, calls, woo };
}

const order = (orderId: string, rankedAt: string): OrderData => ({ orderId, platform: 'woo', orderDate: '2026-11-30T10:00:00Z', rankedAt,
  customer: { name: 'Jan Jansen', street: 'Voorbeeldstraat 1', postalCode: '1234 AB', city: 'Amsterdam', countryCode: 'NL' },
  items: [{ orderItemId: '1', code: 'VB-001', title: 'Voorbeeld product', unitPrice: 1000, totalPrice: 1000, quantity: 1, quantityShipped: 1, quantityCancelled: 0 }],
  charges: [], shipmentIds: [] });

test('late payment gets the next number and issued numbers stay', async () => {
  const t = setup();
  t.paid.push({ orderId: 'A', rankedAt: '2026-12-01T10:00:00Z' }, { orderId: 'B', rankedAt: '2026-12-03T10:00:00Z' });
  await t.woo.index.sync();
  saveSettings(t.db, { companyName: 'Mijn Bedrijf', street: 'Hoofdstraat 1', postalCode: '1000AA', city: 'Utrecht', kvk: '12345678', btw: 'NL123456789B01' });
  const config = loadConfig({ ...{ WOO_URL: 'https://shop.example.com', WOO_CONSUMER_KEY: 'k', WOO_CONSUMER_SECRET: 's' },
    DATA_DIR: mkdtempSync(join(tmpdir(), 'data-')), INVOICES_DIR: mkdtempSync(join(tmpdir(), 'inv-')) });
  const snapshots = new SnapshotStore();
  const deps = { config, db: t.db, snapshots, assets: new AssetCache(t.db, config.dataDir), platforms: { woo: t.woo },
    renderer: { renderPdf: async () => Buffer.from('%PDF'), rasterize: async () => Buffer.alloc(0) } };
  const { invoiceNumber } = await confirmInvoice(deps, snapshots.put(order('B', '2026-12-03T10:00:00Z'), {}).id);
  assert.equal(invoiceNumber, 'W2026-0002');

  t.paid.push({ orderId: 'C', rankedAt: '2026-12-05T10:00:00Z' }); // created 30 Nov, paid 5 Dec
  await t.woo.index.sync();
  assert.equal(orderSequence(t.db, 'woo', 'C').sequence, 3);
  assert.equal(orderSequence(t.db, 'woo', 'B').sequence, 2);
});

test('first sync covers from January last year', async () => {
  const t = setup('2026-12-04T09:00:00Z');
  await t.woo.index.sync();
  assert.equal(t.calls[0], '2024-12-31T00:00:00.000Z'); // a day before the coverage day
  assert.deepEqual(numberingState(t.db, 'woo'), { coverageStart: '2025-01-01', offsetYear: null, offset: null });
  assert.equal(getMeta(t.db, 'woo', 'modified_watermark'), '2026-12-04T09:00:00.000Z');
  await t.woo.index.sync();
  assert.equal(t.calls[1], '2026-12-04T08:00:00.000Z');
});

test('an install indexed under an older rule rescans once from its coverage start', async () => {
  const t = setup('2026-12-04T09:00:00Z');
  setMeta(t.db, 'woo', 'coverage_start', '2025-01-01');
  setMeta(t.db, 'woo', 'modified_watermark', '2026-12-01T00:00:00.000Z');
  t.api.fail = true;
  await assert.rejects(t.woo.index.sync(), /down/);
  assert.equal(getMeta(t.db, 'woo', 'index_rule'), null);
  t.api.fail = false;
  await t.woo.index.sync();
  assert.equal(t.calls[1], '2024-12-31T00:00:00.000Z'); // a failed rescan rescans again
  assert.equal(getMeta(t.db, 'woo', 'index_rule'), '2');
  await t.woo.index.sync();
  assert.equal(t.calls[2], '2026-12-04T08:00:00.000Z');
});

test('failed sync does not move the watermark', async () => {
  const t = setup('2026-12-04T09:00:00Z');
  await t.woo.index.sync();
  t.api.fail = true;
  await assert.rejects(t.woo.index.sync(), /down/);
  assert.equal(getMeta(t.db, 'woo', 'modified_watermark'), '2026-12-04T09:00:00.000Z');
});

test('a failed first run keeps the scan in step with the stored coverage start', async () => {
  const db = openDb(':memory:');
  const calls: string[] = [];
  let clock = '2026-12-20T12:00:00Z', fail = true;
  const woo = createWooPlatform({ db, tz: TZ, thumbs: { get: async () => null }, now: () => new Date(clock),
    api: { getOrder: async () => { throw new Error('unused'); },
      listPaidOrdersModifiedAfter: async (iso) => { calls.push(iso); if (fail) throw new Error('bad keys'); return []; } } });
  await assert.rejects(woo.index.sync(), /bad keys/);
  clock = '2027-01-10T12:00:00Z'; fail = false;
  await woo.index.sync();
  assert.equal(numberingState(db, 'woo').coverageStart, '2025-01-01');
  assert.deepEqual(calls, ['2024-12-31T00:00:00.000Z', '2024-12-31T00:00:00.000Z']);
});

test('thumbnails come from each item\'s image', async () => {
  const db: Db = openDb(':memory:');
  const o = order('A', '2026-12-01T10:00:00Z');
  o.items.push({ ...o.items[0], orderItemId: '2' }); // no image: no thumbnail
  o.items[0].image = { key: 'woo-p501', url: 'https://shop.example.com/a.jpg' };
  const asked: string[] = [];
  const woo = createWooPlatform({ db, tz: TZ,
    api: { getOrder: async () => o, listPaidOrdersModifiedAfter: async () => [] },
    thumbs: { get: async (key, url) => { asked.push(`${key} ${url}`); return 'data:image/png;base64,eA=='; } } });
  assert.deepEqual(await woo.thumbnails(o), { 1: 'data:image/png;base64,eA==' });
  assert.deepEqual(asked, ['woo-p501 https://shop.example.com/a.jpg']);
  assert.deepEqual(woo.labels, { order: 'Bestelnummer webshop', code: 'Artikelcode' });
  assert.equal(woo.uploads, false);
  assert.equal(woo.parseOrderId('#1234'), '1234');
});
