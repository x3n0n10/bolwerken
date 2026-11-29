import type { Db } from './db.ts';

// Invoice number as a file-name stem; two numbers with the same stem share one PDF.
export const fileStem = (n: string): string => n.replace(/[^A-Za-z0-9_-]/g, '-');

type Token = string | { year: 4 | 2 } | { number: number };

const LITERAL = /^[A-Za-z0-9_/-]*$/;
const yearFmts = new Map<string, Intl.DateTimeFormat>();
const yearOf = (date: Date, tz: string) => {
  let f = yearFmts.get(tz);
  if (!f) yearFmts.set(tz, (f = new Intl.DateTimeFormat('en', { timeZone: tz, year: 'numeric' })));
  return Number(f.format(date));
};

// The one place placeholders are understood.
function parseFormat(format: string): Token[] | { error: string } {
  const tokens: Token[] = [];
  let numbers = 0;
  let years = 0;
  for (const t of format.split(/(\{[^{}]*\})/).filter(Boolean)) {
    if (!/^\{[^{}]*\}$/.test(t)) {
      if (!LITERAL.test(t)) return { error: 'Ongeldig teken in het nummerformaat: alleen letters, cijfers, _, / en - zijn toegestaan.' };
      tokens.push(t);
    } else if (t === '{YYYY}' || t === '{YY}') {
      if (++years > 1) return { error: 'Het formaat mag maar één jaartal ({YYYY} of {YY}) bevatten.' };
      tokens.push({ year: t === '{YYYY}' ? 4 : 2 });
    } else {
      const m = /^\{NUMBER:(\d+)\}$/.exec(t);
      if (!m) return { error: `Onbekende plaatshouder ${t}.` };
      if (+m[1] < 1 || +m[1] > 10) return { error: '{NUMBER:n} vereist n tussen 1 en 10.' };
      tokens.push({ number: +m[1] });
      numbers++;
    }
  }
  return numbers === 1 ? tokens : { error: 'Het formaat moet precies één {NUMBER:n} bevatten.' };
}

function tokensOrThrow(format: string): Token[] {
  const t = parseFormat(format);
  if ('error' in t) throw new Error(t.error);
  return t;
}

export const validateFormat = (format: string): string | null => {
  const t = parseFormat(format);
  return 'error' in t ? t.error : null;
};

export const validateNext = (n: unknown): string | null =>
  Number.isSafeInteger(n) && (n as number) >= 1 ? null : 'Het volgende nummer moet een geheel getal vanaf 1 zijn.';

export function formatInvoiceNumber(format: string, n: number, date: Date, tz: string): string {
  const y = String(yearOf(date, tz));
  return tokensOrThrow(format).map((t) =>
    typeof t === 'string' ? t : 'year' in t ? y.slice(-t.year) : String(n).padStart(t.number, '0')).join('');
}

export const counterScope = (format: string, date: Date, tz: string): string =>
  tokensOrThrow(format).some((t) => typeof t === 'object' && 'year' in t) ? String(yearOf(date, tz)) : 'global';

// `literal` maps the format's fixed text, e.g. to file stems.
const compile = (format: string, literal = (t: string) => t) => {
  const re = new RegExp(`^${tokensOrThrow(format).map((t) =>
    typeof t === 'string' ? RegExp.escape(literal(t)) : 'year' in t ? `(?<y${t.year}>\\d{${t.year}})` : `(?<n>\\d{${t.number},})`).join('')}$`);
  return (s: string): { year?: number; n: number } | null => {
    const g = re.exec(s)?.groups;
    if (!g) return null;
    const year = g.y4 ? +g.y4 : g.y2 ? 2000 + +g.y2 : undefined;
    return year === undefined ? { n: +g.n } : { year, n: +g.n };
  };
};

export const parseInvoiceNumber = (format: string, s: string) => compile(format)(s);

export function peekNextNumber(db: Db, format: string, date: Date, tz: string): { scope: string; value: number; formatted: string } {
  const scope = counterScope(format, date, tz);
  const row = db.prepare('SELECT next_value FROM counters WHERE scope = ?').get(scope) as { next_value: number } | undefined;
  const value = row?.next_value ?? 1;
  return { scope, value, formatted: formatInvoiceNumber(format, value, date, tz) };
}

export function wouldCollide(db: Db, format: string, nextValue: number, date: Date, tz: string): boolean {
  const scope = counterScope(format, date, tz);
  // compare as file stems: 'F/0001' and 'F-0001' share one PDF
  const parse = compile(format, fileStem);
  return (db.prepare('SELECT invoice_number FROM invoices').all() as { invoice_number: string }[]).some((r) => {
    const p = parse(fileStem(r.invoice_number));
    return p !== null && String(p.year ?? 'global') === scope && p.n >= nextValue;
  });
}

export function setNextValue(db: Db, scope: string, value: number): void {
  db.prepare('INSERT INTO counters (scope, next_value) VALUES (?, ?) ON CONFLICT(scope) DO UPDATE SET next_value = excluded.next_value').run(scope, value);
}
