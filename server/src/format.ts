// No Node imports: the web app imports this file too.
import type { Cents } from './money.ts';

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const dateFmts = new Map<string, Intl.DateTimeFormat>();

export const formatEuro = (c: Cents): string => euro.format(c / 100);

export function formatDate(isoOrDate: string | Date, tz: string): string {
  // A bare calendar date must not shift with the timezone.
  if (typeof isoOrDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) { isoOrDate = `${isoOrDate}T12:00:00Z`; tz = 'UTC'; }
  let f = dateFmts.get(tz);
  if (!f) dateFmts.set(tz, (f = new Intl.DateTimeFormat('nl-NL', { timeZone: tz, day: 'numeric', month: 'numeric', year: 'numeric' })));
  return f.format(new Date(isoOrDate));
}

const ymdFmts = new Map<string, Intl.DateTimeFormat>();

// Non-empty parts joined by spaces (names, street lines).
export const joinWords = (...p: (string | undefined)[]): string => p.filter(Boolean).join(' ');

// YYYY-MM-DD calendar date of an instant in the given timezone.
export function localDate(iso: string, tz: string): string {
  let f = ymdFmts.get(tz);
  if (!f) ymdFmts.set(tz, (f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })));
  return f.format(new Date(iso));
}
