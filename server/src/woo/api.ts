import { joinWords, localDate } from '../format.ts';
import { shippedLineTotal } from '../money.ts';
import type { Cents } from '../money.ts';
import type { Customer, OrderData, OrderItem } from '../orders.ts';
import { WooError } from './client.ts';
import type { WooClient } from './client.ts';

// All WooCommerce REST v3 field names live in this file. Amounts are decimal strings incl. or excl. VAT as named.
type Address = { first_name?: string; last_name?: string; company?: string; address_1?: string; address_2?: string;
  postcode?: string; city?: string; country?: string };
type RawLine = { id: number; name: string; quantity: number; sku?: string; global_unique_id?: string; total: string; total_tax: string;
  product_id?: number; variation_id?: number; image?: { src?: string } };
type RawOrder = { id: number; number: string; status: string; total: string; date_created_gmt: string; date_paid_gmt: string | null;
  date_completed_gmt: string | null; billing?: Address; line_items: RawLine[]; shipping_total: string; shipping_tax: string;
  payment_method_title?: string; shipping_lines?: { method_title?: string }[]; meta_data?: { key: string; value: unknown }[];
  fee_lines?: unknown[]; coupon_lines?: unknown[]; tax_lines?: { rate_percent: number }[]; refunds?: { id: number; total: string }[] };
type RawRefund = { shipping_lines?: { total: string; total_tax: string }[]; line_items?: { quantity: number; meta_data?: { key: string; value: unknown }[] }[] };

// A deny-list, so plugin statuses (e.g. delivered) and refunded orders count as paid
export const UNPAID_STATUSES = ['pending', 'failed', 'cancelled', 'on-hold', 'checkout-draft'];
const isPaid = (o: { status: string; date_paid_gmt: string | null }) => !!o.date_paid_gmt && !UNPAID_STATUSES.includes(o.status);
// Woo's `_gmt` fields carry no zone
const gmt = (s: string) => `${s}Z`;

// Sum of decimal strings in cents, rounded once.
function cents(...amounts: string[]): Cents {
  const c = Math.round(amounts.reduce((s, a) => s + Number(a), 0) * 100);
  if (!Number.isFinite(c)) throw new WooError(502, 'De webshop gaf een onverwacht bedrag');
  return c;
}

// The shipping part of a refund remainder stays outside the VAT like the shipping: exact from the refunds'
// shipping lines when every refund has them, else the remainder capped by the shipping.
function splitRefund(rest: Cents, shipping: Cents, refunds: RawRefund[]): { shippingPart: Cents; otherPart: Cents } {
  if (rest < 1) return { shippingPart: 0, otherPart: rest };
  const lines = refunds.map((r) => r.shipping_lines);
  const known = lines.every((l) => l !== undefined)
    ? Math.abs(cents(...lines.flatMap((l) => (l ?? []).flatMap((x) => [x.total, x.total_tax])))) : shipping;
  const shippingPart = Math.min(rest, shipping, known);
  return { shippingPart, otherPart: rest - shippingPart };
}

export { normalizeWooOrderId } from './id.ts';

function toCustomer(b: Address = {}): Customer {
  const c: Customer = { name: joinWords(b.first_name, b.last_name), street: joinWords(b.address_1, b.address_2),
    postalCode: b.postcode ?? '', city: b.city ?? '', countryCode: b.country ?? '' };
  if (b.company) c.company = b.company;
  return c;
}

// The shipment-tracking plugin's latest valid ship date (unix seconds, as a string), as a local date.
function latestTrackingShipDate(meta: RawOrder['meta_data'], tz: string): string | undefined {
  const shipped = Math.max(0, ...[meta?.find((m) => m.key === '_wc_shipment_tracking_items')?.value].flat()
    .map((t) => (t as { date_shipped?: unknown } | null)?.date_shipped)
    .filter((v): v is string => typeof v === 'string')
    .map(Number).filter((n) => Number.isFinite(new Date(n * 1000).getTime())));
  return shipped > 0 ? localDate(new Date(shipped * 1000).toISOString(), tz) : undefined;
}

// Woo titles come HTML-escaped; the template escapes again. &amp; last so "&amp;lt;" stays "&lt;".
const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#039;': "'", '&#39;': "'" };
const decode = (t?: string) => (t ?? '').replace(/&(?:lt|gt|quot|#0?39);/g, (e) => ENTITIES[e]).replaceAll('&amp;', '&').trim();

export class WooApi {
  #c: WooClient;
  #tz: string;
  constructor(client: WooClient, tz: string) { this.#c = client; this.#tz = tz; }

  async getOrder(id: string): Promise<OrderData> {
    const { json: o } = await this.#c.getJson<RawOrder>(`/orders/${encodeURIComponent(id)}`);
    if (o.number !== id) throw new WooError(409, 'Dit bestelnummer hoort bij een andere bestelling in de webshop');
    if (!isPaid(o)) throw new WooError(409, 'Deze bestelling is nog niet betaald');
    if (o.fee_lines?.length || o.coupon_lines?.length) {
      throw new WooError(422, 'Deze bestelling heeft extra kosten of een kortingscode; die kan bolwerken nog niet op een factuur zetten');
    }
    if (o.tax_lines?.some((t) => t.rate_percent !== 21)) {
      throw new WooError(422, 'Deze bestelling heeft een ander btw-tarief dan 21%; die kan bolwerken nog niet factureren');
    }

    const refunded = new Map<string, number>(); // line id -> refunded units
    const refunds = o.refunds?.length ? (await this.#c.getJson<RawRefund[]>(`/orders/${encodeURIComponent(id)}/refunds`)).json : [];
    for (const line of refunds.flatMap((r) => r.line_items ?? [])) {
      const lineId = line.meta_data?.find((m) => m.key === '_refunded_item_id')?.value;
      if (lineId !== undefined) refunded.set(String(lineId), (refunded.get(String(lineId)) ?? 0) + Math.abs(line.quantity));
    }

    let removedItemValue = 0;
    const shipDate = latestTrackingShipDate(o.meta_data, this.#tz) // else when the order was completed
      ?? (o.date_completed_gmt ? localDate(gmt(o.date_completed_gmt), this.#tz) : undefined);
    const items = o.line_items.map((l) => {
      const totalPrice = cents(l.total, l.total_tax);
      const gone = Math.min(refunded.get(String(l.id)) ?? 0, l.quantity);
      const item: OrderItem = { orderItemId: String(l.id), code: l.global_unique_id || l.sku || '', title: l.name,
        unitPrice: Math.round(totalPrice / l.quantity), totalPrice, quantity: l.quantity,
        quantityShipped: l.quantity - gone, quantityCancelled: gone };
      if (shipDate) item.shipDate = shipDate;
      // variations have their own image
      if (l.product_id && l.image?.src) item.image = { key: l.variation_id ? `woo-v${l.variation_id}` : `woo-p${l.product_id}`, url: l.image.src };
      removedItemValue += totalPrice - shippedLineTotal(item); // the line's remainder, so invoiced + removed = paid for the line
      return item;
    });

    const charges: OrderData['charges'] = [];
    const shipping = cents(o.shipping_total, o.shipping_tax);
    // Woo stores every line rounded to cents, so its total is their exact sum; a mismatch means parts we do not map
    if (cents(o.total) !== items.reduce((s, i) => s + i.totalPrice, shipping)) {
      throw new WooError(422, 'Het totaal van deze bestelling klopt niet met de regels; bolwerken kan deze bestelling nog niet factureren');
    }
    const methods = (o.shipping_lines ?? []).map((l) => decode(l.method_title)).filter(Boolean).join(', ');
    if (shipping > 0) charges.push({ label: methods || 'Verzendkosten', amount: shipping, outsideVat: true });
    // Dropping refunded units must leave the invoice at what was paid after refunds: amount-only refunds
    // become a negative line, units refunded for less than their value a positive correction.
    const totalRefunded = (o.refunds ?? []).reduce((s, r) => s + Math.abs(cents(r.total)), 0);
    const { shippingPart, otherPart: rest } = splitRefund(totalRefunded - removedItemValue, shipping, refunds);
    if (shippingPart > 0) charges.push({ label: 'Terugbetaling verzendkosten', amount: -shippingPart, outsideVat: true });
    if (rest >= 1) charges.push({ label: 'Terugbetaling', amount: -rest });
    if (rest <= -1) charges.push({ label: 'Correctie terugbetaling', amount: -rest });

    const method = decode(o.payment_method_title);
    return { orderId: id, platform: 'woo', orderDate: gmt(o.date_created_gmt), rankedAt: gmt(o.date_paid_gmt!), customer: toCustomer(o.billing),
      items, charges, shipmentIds: [], ...(method && { paymentMethod: method }) };
  }

  async listPaidOrdersModifiedAfter(isoUtc: string): Promise<{ orderId: string; rankedAt: string }[]> {
    const out: { orderId: string; rankedAt: string }[] = [];
    for (let page = 1, totalPages = 1; page <= totalPages; page++) {
      const r = await this.#c.getJson<{ id: number; status: string; date_paid_gmt: string | null }[]>('/orders', { _fields: 'id,status,date_paid_gmt', modified_after: isoUtc, dates_are_gmt: 'true',
        status: 'any', per_page: '100', page: String(page) });
      totalPages = r.totalPages;
      for (const o of r.json) if (isPaid(o)) out.push({ orderId: String(o.id), rankedAt: gmt(o.date_paid_gmt!) });
    }
    return out;
  }
}
