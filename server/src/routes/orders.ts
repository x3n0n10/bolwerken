import { Router } from 'express';
import { unshippedCount } from '../bol/api.ts';
import type { InvoiceRequest } from '../bol/types.ts';
import type { Db } from '../db.ts';
import { processableOrders } from '../bol/sync.ts';
import type { Services } from '../app.ts';
import type { PlatformId } from '../orders.ts';
import { platformOf } from '../platforms.ts';

export function ordersRouter({ db, api, snapshots, platforms }: Pick<Services, 'api' | 'snapshots' | 'platforms'> & { db: Db }): Router {
  const r = Router();
  const invoiced = (platform: PlatformId, orderIds: string[]) => new Map((db.prepare(
    `SELECT order_number, invoice_number FROM invoices WHERE platform = ? AND order_number IN (${orderIds.map(() => '?').join(',')})`)
    .all(platform, ...orderIds) as { order_number: string; invoice_number: string }[]).map((x) => [x.order_number, x.invoice_number]));

  r.get('/requests', async (req, res) => {
    const bol = platforms.bol;
    if (!bol || !api) { res.status(404).json({ error: 'Niet gevonden' }); return; }
    const refresh = req.query.refresh === '1';
    // a manual refresh also indexes orders placed since the last hourly sync, so new requests are not filtered out
    if (refresh) await bol.index.sync().catch((e) => console.error(`order sync: ${e instanceof Error ? e.message : e}`));
    // One row per order: an order with several shipments has several requests; keep the earliest.
    const byOrder = new Map<string, InvoiceRequest>();
    for (const x of await api.listInvoiceRequests({ refresh })) {
      const seen = byOrder.get(x.orderId);
      if (!seen || Date.parse(x.requestedAt) < Date.parse(seen.requestedAt)) byOrder.set(x.orderId, x);
    }
    const open = processableOrders(db, [...byOrder.keys()]); // bol only serves orders from the last 3 months
    const list = [...byOrder.values()].filter((x) => open.has(x.orderId));
    const done = invoiced('bol', list.map((x) => x.orderId));
    res.json(list.map((x) => ({ ...x, invoiceNumber: done.get(x.orderId) })));
  });

  r.get('/:platform/orders/:orderId', async (req, res) => {
    const p = platformOf(platforms, req.params.platform);
    const orderId = p.parseOrderId(req.params.orderId);
    if (!orderId) { res.status(400).json({ error: 'Ongeldig bestelnummer' }); return; }
    const order = await p.getOrder(orderId);
    const snap = snapshots.put(order, await p.thumbnails(order));
    const { id: _id, createdAt: _c, ...rest } = snap;
    res.json({ snapshotId: snap.id, order: rest, labels: p.labels, existingInvoice: invoiced(p.id, [order.orderId]).get(order.orderId) ?? null, unshippedCount: unshippedCount(order) });
  });
  return r;
}
