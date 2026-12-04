export type Cents = number;
export const VAT_PERCENT = 21;
export const lineTotal = (l: { quantity: number; unitPrice: Cents }): Cents => l.quantity * l.unitPrice;

// bol prices include 21% VAT; round only on the total.
export function computeTotals(lines: { quantity: number; unitPrice: Cents }[]): { total: Cents; vat: Cents; subtotal: Cents } {
  const total = lines.reduce((s, l) => s + lineTotal(l), 0);
  const vat = Math.round(total * VAT_PERCENT / (100 + VAT_PERCENT));
  return { total, vat, subtotal: total - vat };
}

type Item = { quantity: number; quantityShipped: number; unitPrice: Cents; totalPrice: Cents };

// bol's totalPrice is what the customer paid for all units; differing from unitPrice×quantity means a discount.
export const isDiscounted = (i: Item): boolean => i.totalPrice !== i.unitPrice * i.quantity;

// What the shipped units of an item cost; the stored total, PDF and web all go through this.
export const shippedLineTotal = (i: Item): Cents =>
  isDiscounted(i) ? Math.round(i.totalPrice * i.quantityShipped / i.quantity) : lineTotal({ quantity: i.quantityShipped, unitPrice: i.unitPrice });

// Unit price shown next to the item; for a discounted item the paid price per unit.
export function shownUnitPrice(i: Item): Cents {
  if (!isDiscounted(i)) return i.unitPrice;
  if (i.quantityShipped === 0) return Math.round(i.totalPrice / i.quantity);
  return Math.round(shippedLineTotal(i) / i.quantityShipped);
}

export const DISCOUNT_LABEL = 'incl. korting';
// The label only for a real discount: a unit price rounded from the total (Woo) differs from it by at most quantity/2 cents.
export const showsDiscount = (i: Item): boolean => Math.abs(i.totalPrice - i.unitPrice * i.quantity) * 2 > i.quantity;

export const isOutsideVat = (c: { outsideVat?: true }): boolean => !!c.outsideVat;

// Totals of what gets invoiced; the stored total and the template both use this.
// `charges` are order-level lines incl. VAT (shipping, fees; negative = refund). subtotal and vat cover the
// items and the charges in the VAT base; outsideVat charges are added after, so `total` is what the customer paid.
export function invoiceTotals(items: Item[], charges: { amount: Cents; outsideVat?: true }[] = []) {
  const base = computeTotals([...items.map((i) => shippedLineTotal(i)), ...charges.filter((c) => !isOutsideVat(c)).map((c) => c.amount)].map((unitPrice) => ({ quantity: 1, unitPrice })));
  const outside = charges.filter(isOutsideVat).reduce((s, c) => s + c.amount, 0);
  return { subtotal: base.subtotal, vat: base.vat, total: base.total + outside };
}

// Typed euro amount ('12,50' or '12.50') to cents; null when it is not a plain non-negative amount.
export function parseEuro(input: string): Cents | null {
  const m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}
