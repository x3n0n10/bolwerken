// No Node imports: the web app imports this file too.
import type { Cents } from './money.ts';

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const dateFmts = new Map<string, Intl.DateTimeFormat>();

export const formatEuro = (c: Cents): string => euro.format(c / 100);

export function formatDate(isoOrDate: string | Date, tz: string): string {
  let f = dateFmts.get(tz);
  if (!f) dateFmts.set(tz, (f = new Intl.DateTimeFormat('nl-NL', { timeZone: tz, day: 'numeric', month: 'numeric', year: 'numeric' })));
  return f.format(new Date(isoOrDate));
}
