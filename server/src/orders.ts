import type { Cents } from './money.ts';

export const PLATFORM_IDS = ['bol', 'woo', 'vinted'] as const; // list order
export type PlatformId = typeof PLATFORM_IDS[number];

export interface Customer { company?: string; vatNumber?: string; orderReference?: string /* the customer's own reference */; name: string;
  street: string; postalCode: string; city: string; countryCode: string }
export interface OrderItem { orderItemId: string; code: string; title: string; unitPrice: Cents;
  totalPrice: Cents; // what the customer paid for all `quantity` units, after discounts
  quantity: number; quantityShipped: number; quantityCancelled: number; shipDate?: string /* YYYY-MM-DD */;
  image?: { key: string; url: string } /* thumbnail cache key + source, for platforms whose order carries the image */ }
export interface OrderData { orderId: string; platform: PlatformId; orderDate: string;
  rankedAt: string /* ISO; the numbering rank time (bol: placed time) */; customer: Customer;
  items: OrderItem[]; paymentMethod?: string /* as the shop names it, e.g. iDEAL; fills {METHOD} in the payment line */;
  charges: { label: string; amount: Cents /* incl. VAT; negative = refund */;
    outsideVat?: true /* charge shown below the VAT line, outside the VAT base */ }[]; shipmentIds: string[] }
export interface Snapshot extends OrderData { id: string; createdAt: number;
  thumbnails: Record<string /* orderItemId */, string /* data URI */> }

// Items to invoice; for Woo that means not refunded.
export const invoiceableItems = (o: OrderData): OrderItem[] => o.items.filter((i) => i.quantityShipped > 0);

// Distinct ship dates, oldest first.
export const shipDates = (items: OrderItem[]): string[] =>
  [...new Set(items.map((i) => i.shipDate).filter((d): d is string => !!d))].sort();

export const latestShipDate = (items: OrderItem[]): string | undefined => shipDates(items).at(-1);
