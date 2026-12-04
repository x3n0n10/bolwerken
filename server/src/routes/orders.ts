import { Router } from 'express';
import { normalizeOrderId, ORDER_ID_RE, unshippedCount } from '../bol/api.ts';
import type { InvoiceRequest } from '../bol/types.ts';
import type { Db } from '../db.ts';
import { processableOrders } from '../orderIndex.ts';
import type { Services } from '../app.ts';

export function ordersRouter({ db, api, thumbs, snapshots, orderSync }: Pick<Services, 'api' | 'thumbs' | 'snapshots' | 'orderSync'> & { db: Db }): Router {
  const r = Router();
  const invoiced = (orderIds: string[]) => new Map((db.prepare(
    `SELECT order_number, invoice_number FROM invoices WHERE order_number IN (${orderIds.map(() => '?').join(',')})`)
    .all(...orderIds) as { order_number: string; invoice_number: string }[]).map((x) => [x.order_number, x.invoice_number]));

  r.get('/requests', async (req, res) => {
    const refresh = req.query.refresh === '1';
    // a manual refresh also indexes orders placed since the last hourly sync, so new requests are not filtered out
    if (refresh) await orderSync.sync().catch((e) => console.error(`order sync: ${e instanceof Error ? e.message : e}`));
    // One row per order: an order with several shipments has several requests; keep the earliest.
    const byOrder = new Map<string, InvoiceRequest>();
    for (const x of await api.listInvoiceRequests({ refresh })) {
      const seen = byOrder.get(x.orderId);
      if (!seen || Date.parse(x.requestedAt) < Date.parse(seen.requestedAt)) byOrder.set(x.orderId, x);
    }
    const open = processableOrders(db, [...byOrder.keys()]); // bol only serves orders from the last 3 months
    const list = [...byOrder.values()].filter((x) => open.has(x.orderId));
    const done = invoiced(list.map((x) => x.orderId));
    res.json(list.map((x) => ({ ...x, invoiceNumber: done.get(x.orderId) })));
  });

  r.get('/orders/:orderId', async (req, res) => {
    const orderId = normalizeOrderId(req.params.orderId);
    if (!ORDER_ID_RE.test(orderId)) { res.status(400).json({ error: 'Ongeldig bestelnummer' }); return; }
    const order = await api.getOrder(orderId);
    const byCode = await thumbs.getMany(order.items.map((i) => i.code));
    const thumbnails = Object.fromEntries(order.items.flatMap((i) => byCode[i.code] ? [[i.orderItemId, byCode[i.code]!]] : []));
    const snap = snapshots.put(order, thumbnails);
    const { id: _id, createdAt: _c, ...rest } = snap;
    res.json({ snapshotId: snap.id, order: rest, existingInvoice: invoiced([order.orderId]).get(order.orderId) ?? null, unshippedCount: unshippedCount(order) });
  });
  return r;
}
