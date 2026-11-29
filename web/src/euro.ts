import type { Cents } from '../../server/src/money.ts';

// "4,95" / "4.95" / "5" -> cents; empty -> null (no shipping cost); invalid -> undefined.
export function parseEuro(s: string): Cents | null | undefined {
  const t = s.trim().replace(/^€\s*/, '');
  if (t === '') return null;
  if (!/^\d{1,4}([.,]\d{1,2})?$/.test(t)) return undefined;
  return Math.round(Number(t.replace(',', '.')) * 100);
}
