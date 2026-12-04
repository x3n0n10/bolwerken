import { setTimeout as delay } from 'node:timers/promises';

export const basicAuth = (user: string, pass: string): string => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;

// Only idempotent calls are resent after a network error: a write may have landed.
export async function sendWithRetry(fetchFn: typeof fetch, url: string, init: RequestInit,
  o: { idempotent: boolean; sleep?: (ms: number) => Promise<void>; onUnreachable: () => Error }): Promise<Response> {
  const max = o.idempotent ? 3 : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchFn(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch {
      if (attempt >= max) throw o.onUnreachable();
      await (o.sleep ?? delay)(attempt * 1000);
    }
  }
}
