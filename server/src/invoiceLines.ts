import type { Snapshot } from './orders.ts';
import type { Row } from './render/template.ts';
import { isOutsideVat } from './money.ts';
import { formatEuro } from './format.ts';

// Order-level lines (fees, refunds) in the VAT base as table rows; with outsideRows the only place charges are rendered.
export const chargeRows = (charges: Snapshot['charges'], row: (r: Row) => string): string =>
  charges.filter((c) => !isOutsideVat(c)).map((c) => row({ title: c.label, code: '', qty: '', price: '', total: formatEuro(c.amount) })).join('');

// Charges outside the VAT base (Woo shipping) as label/amount rows for the totals block, below the VAT line.
export const outsideRows = (charges: Snapshot['charges'], row: (label: string, amount: string) => string): string =>
  charges.filter(isOutsideVat).map((c) => row(c.label, formatEuro(c.amount))).join('');
