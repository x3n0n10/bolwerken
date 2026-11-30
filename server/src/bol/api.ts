import { localDate } from '../format.ts';
import type { BolClient } from './client.ts';
import type { Customer, InvoiceRequest, OrderData, OrderItem } from './types.ts';

// All bol v10 field names live in this file.
type Party = { firstName?: string; surname?: string; company?: string; vatNumber?: string; orderReference?: string;
  streetName?: string; houseNumber?: string; houseNumberExtension?: string;
  zipCode?: string; city?: string; countryCode?: string };
type RawOrder = { orderId: string; orderPlacedDateTime: string; billingDetails?: Party; shipmentDetails?: Party;
  orderItems: { orderItemId: string; quantity: number; quantityShipped: number; quantityCancelled: number;
    unitPrice: number; totalPrice: number; product?: { ean: string; title: string } }[] };
type RawShipments = { shipments?: { shipmentId: string; shipmentDateTime?: string; shipmentItems?: { orderItemId: string }[] }[] };
type RawRequest = { orderId: string; shipmentId: string; status: string; statusTransitions?: { statusDateTime: string }[] };

export const ORDER_ID_RE = /^[A-Za-z0-9]{6,20}$/;
export const normalizeOrderId = (s: string): string => s.replace(/\s+/g, '');

// Earliest (dir -1) or latest (dir 1) of ISO timestamps; undefined when empty.
const extremeIso = (dates: string[], dir: 1 | -1): string | undefined =>
  dates.reduce<string | undefined>((m, d) => (m === undefined || (Date.parse(d) - Date.parse(m)) * dir > 0 ? d : m), undefined);

const join = (...p: (string | undefined)[]) => p.filter(Boolean).join(' ');

function toCustomer(o: RawOrder): Customer {
  const p = o.billingDetails ?? o.shipmentDetails ?? {};
  const c: Customer = {
    name: join(p.firstName, p.surname),
    street: join(p.streetName, p.houseNumber, p.houseNumberExtension),
    postalCode: p.zipCode ?? '', city: p.city ?? '', countryCode: p.countryCode ?? '',
  };
  if (p.company) c.company = p.company;
  if (p.vatNumber) c.vatNumber = p.vatNumber;
  const ref = p.orderReference?.trim();
  if (ref && normalizeOrderId(ref) !== o.orderId) c.orderReference = ref; // customers often just repeat the bol order number
  return c;
}

export class BolApi {
  #c: BolClient;
  #tz: string;
  #requests: { at: number; list: Promise<InvoiceRequest[]> } | null = null;
  constructor(client: BolClient, tz = 'Europe/Amsterdam') { this.#c = client; this.#tz = tz; }

  async getOrder(orderId: string): Promise<OrderData> {
    const id = encodeURIComponent(orderId);
    const [order, s] = await Promise.all([
      this.#c.requestJson<RawOrder>('GET', `/retailer/orders/${id}`),
      this.#c.requestJson<RawShipments>('GET', '/retailer/shipments', { query: { 'order-id': orderId } }),
    ]);
    // shortcut: only page 1 of shipments is read; one order's shipments fit there
    const shipments = s.shipments ?? [];
    const items: OrderItem[] = order.orderItems.map((i) => {
      const dates = shipments.filter((x) => x.shipmentItems?.some((si) => si.orderItemId === i.orderItemId))
        .map((x) => x.shipmentDateTime).filter((d): d is string => !!d);
      const item: OrderItem = {
        orderItemId: i.orderItemId, ean: i.product?.ean ?? '', title: i.product?.title ?? '',
        unitPrice: Math.round(i.unitPrice * 100), totalPrice: Math.round(i.totalPrice * 100), quantity: i.quantity,
        quantityShipped: i.quantityShipped, quantityCancelled: i.quantityCancelled,
      };
      // an item split over several shipments gets the latest date
      const last = extremeIso(dates, 1);
      if (last) item.shipDate = localDate(last, this.#tz);
      return item;
    });
    return { orderId: order.orderId, orderDate: order.orderPlacedDateTime, customer: toCustomer(order),
      items, shipmentIds: shipments.map((x) => x.shipmentId) };
  }

  listInvoiceRequests({ refresh = false }: { refresh?: boolean } = {}): Promise<InvoiceRequest[]> {
    if (!refresh && this.#requests && Date.now() - this.#requests.at < 60_000) return this.#requests.list;
    const list = this.#fetchRequests();
    const entry = { at: Date.now(), list };
    this.#requests = entry;
    list.catch(() => { if (this.#requests === entry) this.#requests = null; });
    return list;
  }

  async #fetchRequests(): Promise<InvoiceRequest[]> {
    const out: InvoiceRequest[] = [];
    // shortcut: at most 10 pages of open requests are read, upgrade if a seller has more
    for (let page = 1; page <= 10; page++) {
      const r = await this.#c.requestJson<{ invoiceRequests?: RawRequest[] }>('GET', '/retailer/shipments/invoices/requests',
        { query: { state: 'OPEN', page: String(page) } });
      if (!r.invoiceRequests?.length) break;
      for (const x of r.invoiceRequests) {
        out.push({ orderId: x.orderId, shipmentId: x.shipmentId, status: x.status,
          requestedAt: extremeIso((x.statusTransitions ?? []).map((t) => t.statusDateTime), -1) ?? '' });
      }
      if (page === 10) console.warn('bol: invoice request list truncated at 10 pages');
    }
    return out;
  }

  // Orders whose latest change was on `day`; bol pages hold 50.
  async listOrdersChangedOn(day: string): Promise<{ orderId: string; placedAt: string }[]> {
    const out: { orderId: string; placedAt: string }[] = [];
    for (let page = 1; page <= 100; page++) {
      const r = await this.#c.requestJson<{ orders?: { orderId: string; orderPlacedDateTime: string }[] }>('GET', '/retailer/orders',
        { query: { status: 'ALL', 'fulfilment-method': 'ALL', 'latest-change-date': day, page: String(page) } });
      const orders = r.orders ?? [];
      for (const o of orders) out.push({ orderId: o.orderId, placedAt: o.orderPlacedDateTime });
      if (orders.length < 50) break;
      if (page === 100) console.warn(`bol: order list for ${day} truncated at 100 pages`);
    }
    return out;
  }

  async getPrimaryImageUrl(ean: string): Promise<string | null> {
    const r = await this.#c.request<{ assets?: { variants?: { url: string }[] }[] }>(
      'GET', `/retailer/products/${encodeURIComponent(ean)}/assets`, { query: { usage: 'PRIMARY' } });
    return r.json?.assets?.[0]?.variants?.[0]?.url ?? null;
  }

  async uploadInvoice(shipmentId: string, pdf: Uint8Array<ArrayBuffer>): Promise<string> {
    const body = new FormData();
    body.append('invoice', new Blob([pdf], { type: 'application/pdf' }), 'invoice.pdf');
    const r = await this.#c.requestJson<{ processStatusId: string }>(
      'POST', `/retailer/shipments/invoices/${encodeURIComponent(shipmentId)}`, { body });
    return r.processStatusId;
  }

  async getProcessStatus(id: string): Promise<'pending' | 'success' | 'failure'> {
    const r = await this.#c.requestJson<{ status: string }>('GET', `/shared/process-status/${encodeURIComponent(id)}`);
    return STATUS.get(r.status) ?? 'failure';
  }
}

const STATUS = new Map<string, 'pending' | 'success' | 'failure'>([['PENDING', 'pending'], ['SUCCESS', 'success']]);

export const invoiceableItems = (o: OrderData): OrderItem[] => o.items.filter((i) => i.quantityShipped > 0);

// Distinct ship dates, oldest first.
export const shipDates = (items: OrderItem[]): string[] =>
  [...new Set(items.map((i) => i.shipDate).filter((d): d is string => !!d))].sort();

export const latestShipDate = (items: OrderItem[]): string | undefined => shipDates(items).at(-1);

// Items still waiting to ship (neither shipped nor cancelled in full).
export const unshippedCount = (o: OrderData): number =>
  o.items.filter((i) => i.quantityShipped + i.quantityCancelled < i.quantity).length;
