// Invoice number as a file-name stem; two numbers with the same stem share one PDF.
export const fileStem = (n: string): string => n.replace(/[^A-Za-z0-9_-]/g, '-');

type Token = string | { year: 4 | 2 } | { number: number };

const LITERAL = /^[A-Za-z0-9_/-]*$/;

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
  if (numbers !== 1) return { error: 'Het formaat moet precies één {NUMBER:n} bevatten.' };
  return years === 1 ? tokens : { error: 'Het formaat moet een jaartal ({YYYY} of {YY}) bevatten.' };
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

export function formatInvoiceNumber(format: string, sequence: number, year: number): string {
  const y = String(year);
  return tokensOrThrow(format).map((t) =>
    typeof t === 'string' ? t : 'year' in t ? y.slice(-t.year) : String(sequence).padStart(t.number, '0')).join('');
}
