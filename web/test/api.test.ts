import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, getInvoice, getOrder } from '../src/api.ts';

const stub = (res: Response) => { globalThis.fetch = (async () => res) as typeof fetch; };

test('ApiError carries status and the server Dutch message', async () => {
  stub(Response.json({ error: 'Ongeldig bestelnummer' }, { status: 400 }));
  await assert.rejects(getOrder('bol', 'x'), (e: ApiError) => e instanceof ApiError && e.status === 400 && e.message === 'Ongeldig bestelnummer');
});

test('non-JSON error body falls back to a generic Dutch message with the status', async () => {
  stub(new Response('<html>Bad Gateway</html>', { status: 502 }));
  await assert.rejects(getOrder('bol', '1'), (e: ApiError) => e.status === 502 && /Er ging iets mis/.test(e.message) && e.message.includes('502'));
});

test('network failure becomes an ApiError', async () => {
  globalThis.fetch = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
  await assert.rejects(getOrder('bol', '1'), (e: ApiError) => e instanceof ApiError && e.status === 0);
});

test('invoice numbers with a slash are URL-encoded; order numbers lose whitespace', async () => {
  const urls: string[] = [];
  globalThis.fetch = (async (u: string) => { urls.push(u); return Response.json({}); }) as unknown as typeof fetch;
  await getInvoice('2026/0001');
  await getOrder('bol', ' 100 0001 ');
  await getOrder('woo', ' #1234 ');
  assert.deepEqual(urls, ['/api/invoices/2026%2F0001', '/api/bol/orders/1000001', '/api/woo/orders/%231234']);
});
