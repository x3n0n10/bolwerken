import { normalizeOrderId } from '../bol/api.ts';

// Browser-safe: the web app uses it too.
export function normalizeWooOrderId(input: string): string | null {
  const s = normalizeOrderId(input).replace(/^#/, '').replace(/^0+/, '');
  return /^\d{1,10}$/.test(s) ? s : null;
}
