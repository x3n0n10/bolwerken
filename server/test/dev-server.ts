// Dev-only fake backend for browser checks: real app and renderer, fixture-backed bol. Never shipped.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import { AssetCache } from '../src/assets.ts';
import { BolApi } from '../src/bol/api.ts';
import type { BolClient } from '../src/bol/client.ts';
import { bolIndexRun } from '../src/bol/sync.ts';
import { loadConfig } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { OrderSync } from '../src/orderSync.ts';
import { Renderer } from '../src/render/browser.ts';
import { SnapshotStore } from '../src/snapshots.ts';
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

const dir = mkdtempSync(join(tmpdir(), 'bolwerken-dev-'));
const config = loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', CHROMIUM_NO_SANDBOX: 'true', PORT: '3000', ...process.env, DATA_DIR: dir, INVOICES_DIR: dir });
const db = openDb(join(dir, 'bolwerken.db'));
const renderer = await Renderer.launch(config);
const api = new BolApi(client, config.tz);
const orderSync = new OrderSync(bolIndexRun({ db, api, tz: config.tz }));
orderSync.start();
createApp({ config, db, api, renderer, thumbs: { getMany: async () => ({}) }, snapshots: new SnapshotStore(), assets: new AssetCache(db, dir), orderSync })
  .listen(config.port, () => console.log(`dev server on ${config.port}`));
