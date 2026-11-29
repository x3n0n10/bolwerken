export type Cents = number;

// bol prices include 21% VAT; round only on the total.
export function computeTotals(lines: { quantity: number; unitPrice: Cents }[], shipping: Cents | null): { total: Cents; vat: Cents; subtotal: Cents } {
  const total = lines.reduce((s, l) => s + l.quantity * l.unitPrice, shipping ?? 0);
  const vat = Math.round(total * 21 / 121);
  return { total, vat, subtotal: total - vat };
}
