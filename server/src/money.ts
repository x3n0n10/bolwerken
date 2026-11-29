export type Cents = number;
export const VAT_PERCENT = 21;
export const lineTotal = (l: { quantity: number; unitPrice: Cents }): Cents => l.quantity * l.unitPrice;

// bol prices include 21% VAT; round only on the total.
export function computeTotals(lines: { quantity: number; unitPrice: Cents }[], shipping: Cents | null): { total: Cents; vat: Cents; subtotal: Cents } {
  const total = lines.reduce((s, l) => s + lineTotal(l), shipping ?? 0);
  const vat = Math.round(total * VAT_PERCENT / (100 + VAT_PERCENT));
  return { total, vat, subtotal: total - vat };
}
