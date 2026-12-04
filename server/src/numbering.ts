// Invoice number as a file-name stem; two numbers with the same stem share one PDF.
export const fileStem = (n: string): string => n.replace(/[^A-Za-z0-9_-]/g, '-');

type Token = string | { year: 4 | 2 } | { month: true } | { day: true } | { number: number };

const LITERAL = /^[A-Za-z0-9_/-]*$/;

// The one place placeholders are understood.
function parseFormat(format: string): Token[] | { error: string } {
  const tokens: Token[] = [];
  let numbers = 0;
  let years = 0;
  let months = 0;
  let days = 0;
  for (const t of format.split(/(\{[^{}]*\})/).filter(Boolean)) {
    if (!/^\{[^{}]*\}$/.test(t)) {
      if (!LITERAL.test(t)) return { error: 'Ongeldig teken in het nummerformaat: alleen letters, cijfers, _, / en - zijn toegestaan.' };
      tokens.push(t);
    } else if (t === '{YYYY}' || t === '{YY}') {
      if (++years > 1) return { error: 'Het formaat mag maar één jaartal ({YYYY} of {YY}) bevatten.' };
      tokens.push({ year: t === '{YYYY}' ? 4 : 2 });
    } else if (t === '{MM}' || t === '{DD}') {
      if (t === '{MM}' ? ++months > 1 : ++days > 1) return { error: `Het formaat mag ${t} maar één keer bevatten.` };
      tokens.push(t === '{MM}' ? { month: true } : { day: true });
    } else {
      const m = /^\{NUMBER:(\d+)\}$/.exec(t);
      if (!m) return { error: `Onbekende plaatshouder ${t}.` };
      if (+m[1] < 1 || +m[1] > 10) return { error: '{NUMBER:n} vereist n tussen 1 en 10.' };
      tokens.push({ number: +m[1] });
      numbers++;
    }
  }
  if (numbers !== 1) return { error: 'Het formaat moet precies één {NUMBER:n} bevatten.' };
  if (days && !months) return { error: '{DD} vereist ook {MM} in het formaat.' };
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

export const countsPerDay = (format: string): boolean => tokensOrThrow(format).some((t) => typeof t === 'object' && 'day' in t);

// `day` is YYYY-MM-DD.
export function formatInvoiceNumber(format: string, sequence: number, day: string): string {
  return tokensOrThrow(format).map((t) =>
    typeof t === 'string' ? t
      : 'year' in t ? day.slice(0, 4).slice(-t.year)
      : 'month' in t ? day.slice(5, 7)
      : 'day' in t ? day.slice(8, 10)
      : String(sequence).padStart(t.number, '0')).join('');
}
