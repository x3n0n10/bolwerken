import { Router } from 'express';
import { findInvoiceByOrder, type Db } from '../db.ts';
import { localDate } from '../format.ts';
import type { OrderData } from '../orders.ts';
import { VINTED_ORDER_ID_RE } from '../vinted/platform.ts';

export type VintedForm = { orderId: string; orderDate: string; customer: OrderData['customer']; items: { title: string; quantity: number; totalPrice: number }[];
  shipping: number; paymentMethod?: string };

class Invalid extends Error {}
const str = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > 200) throw new Invalid(`${what} ontbreekt of is ongeldig`);
  return v.trim();
};
const cents = (v: unknown, what: string, min: number): number => {
  if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > 1e9) throw new Invalid(`${what} is ongeldig`);
  return v as number;
};

function parse(body: any, today: string): VintedForm { // eslint-disable-line @typescript-eslint/no-explicit-any
  const orderId = String(body?.orderId ?? '').trim();
  if (!VINTED_ORDER_ID_RE.test(orderId)) throw new Invalid('Bestelnummer is ongeldig');
  const orderDate = body?.orderDate;
  if (typeof orderDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(orderDate) || new Date(`${orderDate}T00:00:00Z`).toISOString().slice(0, 10) !== orderDate)
    throw new Invalid('Besteldatum is ongeldig');
  if (orderDate > today) throw new Invalid('Besteldatum ligt in de toekomst');
  const c = body.customer ?? {};
  const customer = { name: str(c.name, 'Naam'), street: str(c.street, 'Straat'), postalCode: str(c.postalCode, 'Postcode'), city: str(c.city, 'Plaats'),
    countryCode: str(c.countryCode, 'Land').toUpperCase() };
  if (!/^[A-Za-z]{2}$/.test(customer.countryCode)) throw new Invalid('Landcode is ongeldig');
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) throw new Invalid('Voeg minstens één artikel toe');
  const items = body.items.map((i: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const quantity = i?.quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) throw new Invalid('Aantal is ongeldig');
    return { title: str(i.title, 'Omschrijving'), quantity, totalPrice: cents(i.totalPrice, 'Prijs', 0) };
  });
  const pm = body.paymentMethod;
  return { orderId, orderDate, customer, items, shipping: cents(body.shipping ?? 0, 'Verzendkosten', 0),
    ...(typeof pm === 'string' && pm.trim() ? { paymentMethod: pm.trim().slice(0, 100) } : {}) };
}

const toOrder = (f: VintedForm): OrderData => ({
  orderId: f.orderId, platform: 'vinted', orderDate: `${f.orderDate}T12:00:00Z`, rankedAt: `${f.orderDate}T12:00:00Z`, customer: f.customer,
  items: f.items.map((i, n) => ({ orderItemId: String(n), code: '', title: i.title, unitPrice: Math.round(i.totalPrice / i.quantity), totalPrice: i.totalPrice,
    quantity: i.quantity, quantityShipped: i.quantity, quantityCancelled: 0, shipDate: f.orderDate })),
  paymentMethod: f.paymentMethod,
  charges: f.shipping > 0 ? [{ label: 'Verzendkosten', amount: f.shipping, outsideVat: true }] : [],
  shipmentIds: [],
});

export function vintedRouter({ db, tz }: { db: Db; tz: string }): Router {
  const r = Router();
  r.post('/vinted/orders', (req, res) => {
    let order: OrderData;
    try { order = toOrder(parse(req.body, localDate(new Date().toISOString(), tz))); }
    catch (e) {
      if (!(e instanceof Invalid)) throw e;
      res.status(400).json({ error: e.message });
      return;
    }
    if (findInvoiceByOrder(db, 'vinted', order.orderId)) { res.status(409).json({ error: 'Voor deze bestelling is al een factuur gemaakt' }); return; }
    db.prepare(`INSERT INTO vinted_orders (order_id, data, created_at) VALUES (?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET data = excluded.data`).run(order.orderId, JSON.stringify(order), new Date().toISOString());
    res.json({ orderId: order.orderId });
  });
  return r;
}
