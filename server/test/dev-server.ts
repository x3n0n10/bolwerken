// Dev-only fake backend for browser checks: real app and renderer, fixture-backed bol and WooCommerce, plus manual Vinted. Never shipped.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import { AssetCache } from '../src/assets.ts';
import { BolApi } from '../src/bol/api.ts';
import type { BolClient } from '../src/bol/client.ts';
import { createBolPlatform } from '../src/bol/platform.ts';
import { loadConfig } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { Renderer } from '../src/render/browser.ts';
import { SnapshotStore } from '../src/snapshots.ts';
import { WooApi } from '../src/woo/api.ts';
import type { WooClient } from '../src/woo/client.ts';
import { WooError } from '../src/woo/client.ts';
import { createWooPlatform } from '../src/woo/platform.ts';
import { createVintedPlatform } from '../src/vinted/platform.ts';
import { fx } from './fixtures.ts';

const orders: Record<string, string> = { '1000001': 'order-single', '1000002': 'order-business', '1000003': 'order-partial' };
const shipments = (orderId?: string) => orderId === '1000003' ? fx('shipments')
  : { shipments: [{ shipmentId: `S-${orderId}`, shipmentDateTime: '2026-11-04T08:00:00+01:00', shipmentItems: [{ orderItemId: 'OI1' }] }] };
const client = {
  requestJson: async (_m: string, path: string, init?: { query?: Record<string, string> }) => {
    const id = path.match(/^\/retailer\/orders\/(.+)$/)?.[1];
    if (id) { if (!orders[id]) throw new Error('Bestelling niet gevonden'); return fx(orders[id]); }
    if (path === '/retailer/orders') return init?.query?.page === '1' ? { orders: Object.values(orders).map((f) => { const o = fx(f) as { orderId: string; orderPlacedDateTime: string }; return { orderId: o.orderId, orderPlacedDateTime: o.orderPlacedDateTime }; }) } : {};
    if (path === '/retailer/shipments') return shipments(init?.query?.['order-id']);
    if (path === '/retailer/shipments/invoices/requests') return init?.query?.page === '1' ? fx('invoice-requests') : {};
    if (path.startsWith('/retailer/shipments/invoices/')) return { processStatusId: 'P1' };
    return { status: 'SUCCESS' };
  },
} as unknown as BolClient;

// 1001 paid with shipping, 1002 with a partial refund, 1003 on hold (not paid yet)
const wooOrders: Record<string, object> = {
  '1001': { ...fx('woo-order'), id: 1001, number: '1001' },
  '1002': { ...fx('woo-order-refunded'), id: 1002, number: '1002' },
  '1003': { ...fx('woo-order'), id: 1003, number: '1003', status: 'on-hold', date_paid_gmt: null, date_completed_gmt: null },
};
const wooClient = {
  getJson: async (path: string) => {
    if (path === '/orders') return { json: Object.values(wooOrders).filter((o) => (o as { date_paid_gmt: unknown }).date_paid_gmt), totalPages: 1 };
    if (path === '/orders/1002/refunds') return { json: fx('woo-refunds'), totalPages: 1 };
    const o = wooOrders[path.replace(/^\/orders\//, '')];
    if (!o) throw new WooError(404, 'Bestelling niet gevonden in de webshop');
    return { json: o, totalPages: 1 };
  },
} as unknown as WooClient;

const dir = mkdtempSync(join(tmpdir(), 'bolwerken-dev-'));
const config = loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', CHROMIUM_NO_SANDBOX: 'true', PORT: '3000', ...process.env, DATA_DIR: dir, INVOICES_DIR: dir });
const db = openDb(join(dir, 'bolwerken.db'));
const renderer = await Renderer.launch(config);
const api = new BolApi(client, config.tz);
const bol = createBolPlatform({ db, api, thumbs: { getMany: async () => ({}) }, tz: config.tz });
bol.index.start();
const woo = createWooPlatform({ db, api: new WooApi(wooClient, config.tz), thumbs: { get: async () => null }, tz: config.tz });
woo.index.start();
createApp({ config, db, api, renderer, snapshots: new SnapshotStore(), assets: new AssetCache(db, dir), platforms: { bol, woo, vinted: createVintedPlatform({ db }) } })
  .listen(config.port, () => console.log(`dev server on ${config.port}`));
