import { localDate } from '../format.ts';
import type { BolClient } from './client.ts';
import type { Customer, InvoiceRequest, OrderData, OrderItem } from './types.ts';

// All bol v10 field names live in this file.
type Party = { firstName?: string; surname?: string; company?: string; vatNumber?: string;
  streetName?: string; houseNumber?: string; houseNumberExtension?: string;
  zipCode?: string; city?: string; countryCode?: string };
type RawOrder = { orderId: string; orderPlacedDateTime: string; billingDetails?: Party; shipmentDetails?: Party;
  orderItems: { orderItemId: string; quantity: number; quantityShipped: number; quantityCancelled: number;
    unitPrice: number; product: { ean: string; title: string } }[] };
type RawShipments = { shipments?: { shipmentId: string; shipmentDateTime?: string; shipmentItems?: { orderItemId: string }[] }[] };
type RawRequest = { orderId: string; shipmentId: string; status: string; statusTransitions?: { statusDateTime: string }[] };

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
    const shipments = s.shipments ?? [];
    const items: OrderItem[] = order.orderItems.map((i) => {
      const sh = shipments.find((x) => x.shipmentItems?.some((si) => si.orderItemId === i.orderItemId));
      const item: OrderItem = {
        orderItemId: i.orderItemId, ean: i.product.ean, title: i.product.title,
        unitPrice: Math.round(i.unitPrice * 100), quantity: i.quantity,
        quantityShipped: i.quantityShipped, quantityCancelled: i.quantityCancelled,
      };
      if (sh?.shipmentDateTime) item.shipDate = localDate(sh.shipmentDateTime, this.#tz);
      return item;
    });
    return { orderId: order.orderId, orderDate: order.orderPlacedDateTime, customer: toCustomer(order),
      items, shippingCost: null, shipmentIds: shipments.map((x) => x.shipmentId) };
  }

  listInvoiceRequests(refresh = false): Promise<InvoiceRequest[]> {
    if (!refresh && this.#requests && Date.now() - this.#requests.at < 60_000) return this.#requests.list;
    const list = this.#c.requestJson<{ invoiceRequests?: RawRequest[] }>('GET', '/retailer/shipments/invoices/requests')
      .then((r) => (r.invoiceRequests ?? []).map((x) => ({
        orderId: x.orderId, shipmentId: x.shipmentId, status: x.status,
        requestedAt: (x.statusTransitions ?? []).map((t) => t.statusDateTime).sort()[0] ?? '' })));
    const entry = { at: Date.now(), list };
    this.#requests = entry;
    list.catch(() => { if (this.#requests === entry) this.#requests = null; });
    return list;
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

export const latestShipDate = (items: OrderItem[]): string | undefined =>
  items.map((i) => i.shipDate).filter((d): d is string => !!d).sort().at(-1);
