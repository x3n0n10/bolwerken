import type { Snapshot } from './orders.ts';
import type { Row } from './render/template.ts';
import { formatEuro } from './format.ts';

// Order-level lines (shipping, fees, refunds) as table rows; the only place they are rendered.
export const chargeRows = (charges: Snapshot['charges'], row: (r: Row) => string): string =>
  charges.map((c) => row({ title: c.label, code: '', qty: '', price: '', total: formatEuro(c.amount) })).join('');
