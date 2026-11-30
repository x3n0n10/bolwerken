import type { Cents } from '../money.ts';

export interface Customer { company?: string; vatNumber?: string; orderReference?: string /* the customer's own reference */; name: string;
  street: string; postalCode: string; city: string; countryCode: string }
export interface OrderItem { orderItemId: string; ean: string; title: string; unitPrice: Cents;
  totalPrice: Cents; // what the customer paid for all `quantity` units, after discounts
  quantity: number; quantityShipped: number; quantityCancelled: number; shipDate?: string /* YYYY-MM-DD */ }
export interface OrderData { orderId: string; orderDate: string; customer: Customer;
  items: OrderItem[]; shipmentIds: string[] }
export interface Snapshot extends OrderData { id: string; createdAt: number;
  thumbnails: Record<string /* ean */, string /* data URI */> }
export interface InvoiceRequest { orderId: string; shipmentId: string; requestedAt: string; status: string }
