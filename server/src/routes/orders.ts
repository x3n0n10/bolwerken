import { Router } from 'express';
import { unshippedCount } from '../bol/api.ts';
import type { Db } from '../db.ts';
import type { Services } from '../app.ts';

export function ordersRouter({ db, api, thumbs, snapshots }: Pick<Services, 'api' | 'thumbs' | 'snapshots'> & { db: Db }): Router {
  const r = Router();
  const invoiced = (orderIds: string[]) => new Map((db.prepare(
    `SELECT order_number, invoice_number FROM invoices WHERE order_number IN (${orderIds.map(() => '?').join(',')})`)
    .all(...orderIds) as { order_number: string; invoice_number: string }[]).map((x) => [x.order_number, x.invoice_number]));

  r.get('/requests', async (req, res) => {
    const list = await api.listInvoiceRequests({ refresh: req.query.refresh === '1' });
    const done = invoiced(list.map((x) => x.orderId));
    res.json(list.map((x) => ({ ...x, invoiceNumber: done.get(x.orderId) })));
  });

  r.get('/orders/:orderId', async (req, res) => {
    const orderId = req.params.orderId.trim();
    if (!/^\d{6,20}$/.test(orderId)) { res.status(400).json({ error: 'Ongeldig bestelnummer' }); return; }
    const order = await api.getOrder(orderId);
    const snap = snapshots.put(order, await thumbs.getMany(order.items.map((i) => i.ean)));
    const { id: _id, createdAt: _c, ...rest } = snap;
    res.json({ snapshotId: snap.id, order: rest, existingInvoice: invoiced([order.orderId]).get(order.orderId) ?? null, unshippedCount: unshippedCount(order) });
  });
  return r;
}
