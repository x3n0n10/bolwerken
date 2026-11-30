import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BolClient, BolError, BolNotFoundError, ReadOnlyError } from '../src/bol/client.ts';

const SECRET = 's3cret-value';
type Call = { url: string; init: RequestInit };
type Reply = Response | Error;

function setup(replies: Reply[], opts: { readOnly?: boolean; demo?: boolean; log?: (l: string) => void } = {}) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  let apiReplies = [...replies];
  let tokens = 0;
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith('https://login.bol.com/token')) {
      tokens++;
      return Response.json({ access_token: `tok${tokens}`, expires_in: 299 });
    }
    const r = apiReplies.shift();
    if (!r) throw new Error('no reply left');
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof globalThis.fetch;
  const client = new BolClient({
    clientId: 'id', clientSecret: SECRET, demo: opts.demo ?? false, readOnly: opts.readOnly ?? false,
    log: opts.log,
    fetch, sleep: async (ms) => { sleeps.push(ms); },
  });
  return { client, calls, sleeps, api: () => calls.filter((c) => !c.url.includes('login.bol.com')) };
}
const ok = (body: unknown = { a: 1 }) => Response.json(body);

test('readOnly blocks PUT/POST/DELETE before any fetch', async () => {
  const { client, calls } = setup([], { readOnly: true });
  for (const m of ['PUT', 'POST', 'DELETE']) await assert.rejects(client.request(m, '/x'), ReadOnlyError);
  assert.equal(calls.length, 0);
});

test('readOnly allows GET', async () => {
  const { client } = setup([ok()], { readOnly: true });
  assert.deepEqual(await client.request('GET', '/x'), { status: 200, json: { a: 1 } });
});

test('empty body gives json null; query and headers are sent', async () => {
  const { client, api } = setup([new Response(null, { status: 202 })]);
  assert.deepEqual(await client.request('POST', '/retailer/x', { query: { q: '1' }, body: '{}', contentType: 'application/json' }), { status: 202, json: null });
  const c = api()[0]!;
  assert.equal(c.url, 'https://api.bol.com/retailer/x?q=1');
  const h = c.init.headers as Record<string, string>;
  assert.equal(h.Accept, 'application/vnd.retailer.v10+json');
  assert.equal(h['Content-Type'], 'application/json');
  assert.equal(h.Authorization, 'Bearer tok1');
});

test('429 with Retry-After: 3 sleeps 3000ms then retries; gives up after 5 attempts', async () => {
  const r = () => new Response('', { status: 429, headers: { 'Retry-After': '3' } });
  const a = setup([r(), ok()]);
  assert.equal((await a.client.request('GET', '/x')).status, 200);
  assert.deepEqual(a.sleeps, [3000]);
  const b = setup([r(), r(), r(), r(), r(), ok()]);
  await assert.rejects(b.client.request('GET', '/x'), (e: BolError) => e instanceof BolError && e.status === 429);
  assert.equal(b.api().length, 5);
});

test('429 without Retry-After waits 1s; huge value capped at 60s', async () => {
  const { client, sleeps } = setup([new Response('', { status: 429 }), new Response('', { status: 429, headers: { 'Retry-After': '999' } }), ok()]);
  await client.request('GET', '/x');
  assert.deepEqual(sleeps, [1000, 60000]);
});

test('401 refreshes token once; second 401 gives BolError(401)', async () => {
  const a = setup([new Response('', { status: 401 }), ok()]);
  await a.client.request('GET', '/x');
  assert.equal((a.api()[1]!.init.headers as Record<string, string>).Authorization, 'Bearer tok2');
  const b = setup([new Response('', { status: 401 }), new Response('', { status: 401 })]);
  await assert.rejects(b.client.request('GET', '/x'), (e: BolError) => e instanceof BolError && e.status === 401);
  assert.equal(b.api().length, 2);
});

test('token reused across requests until expiry', async () => {
  const { client, calls } = setup([ok(), ok()]);
  await client.request('GET', '/x');
  await client.request('GET', '/y');
  assert.equal(calls.filter((c) => c.url.includes('login.bol.com')).length, 1);
});

test('404 gives BolNotFoundError; other errors include problem title/detail', async () => {
  const a = setup([new Response('', { status: 404 })]);
  await assert.rejects(a.client.request('GET', '/x'), BolNotFoundError);
  const b = setup([Response.json({ title: 'Bad', detail: 'Nope' }, { status: 400 })]);
  await assert.rejects(b.client.request('GET', '/x'), (e: BolError) => e.status === 400 && /Bad.*Nope/.test(e.message));
});

test('network errors retry 3 attempts with 1s, 2s then BolError(0)', async () => {
  const { client, sleeps } = setup([new Error('x'), new Error('x'), new Error('x')]);
  await assert.rejects(client.request('GET', '/x'), (e: BolError) => e.status === 0 && e.message === 'bol is niet bereikbaar');
  assert.deepEqual(sleeps, [1000, 2000]);
});

test('error messages contain neither the secret nor "Bearer"', async () => {
  const { client } = setup([new Response('Bearer tok1 ' + SECRET, { status: 500 })]);
  await assert.rejects(client.request('GET', '/x'), (e: Error) => !e.message.includes(SECRET) && !e.message.includes('Bearer'));
});

test('demo rewrites the first path segment to <segment>-demo', async () => {
  const { client, api } = setup([ok(), ok()], { demo: true });
  await client.request('GET', '/retailer/x');
  await client.request('GET', '/shared/process-status/1');
  assert.equal(api()[0]!.url, 'https://api.bol.com/retailer-demo/x');
  assert.equal(api()[1]!.url, 'https://api.bol.com/shared-demo/process-status/1');
});

test('POST network error is not resent; GET token POST may retry', async () => {
  const { client, api, sleeps } = setup([new Error('x'), ok()]);
  await assert.rejects(client.request('POST', '/x'), (e: BolError) => e.status === 0 && e.message === 'bol is niet bereikbaar');
  assert.equal(api().length, 1);
  assert.deepEqual(sleeps, []);
});

test('concurrent requests share one token fetch', async () => {
  const { client, calls } = setup([ok(), ok(), ok()]);
  await Promise.all([client.request('GET', '/a'), client.request('GET', '/b'), client.request('GET', '/c')]);
  assert.equal(calls.filter((c) => c.url.includes('login.bol.com')).length, 1);
});

test('every fetch carries a timeout signal; ReadOnlyError is a BolError(403)', async () => {
  const { client, calls } = setup([ok()]);
  await client.request('GET', '/x');
  assert.ok(calls.every((c) => c.init.signal instanceof AbortSignal));
  const ro = setup([], { readOnly: true });
  await assert.rejects(ro.client.request('PUT', '/x'), (e: BolError) => e instanceof BolError && e.status === 403);
});

test('sends uppercased method to fetch', async () => {
  const { client, api } = setup([ok()]);
  await client.request('get', '/x');
  assert.equal(api()[0].init.method, 'GET');
});

test('requestJson throws on empty body', async () => {
  const { client } = setup([new Response(null, { status: 202 }), ok()]);
  await assert.rejects(client.requestJson('POST', '/retailer/x'), (e: BolError) => e.status === 202 && /leeg/.test(e.message));
  assert.deepEqual(await client.requestJson('GET', '/retailer/x'), { a: 1 });
});

test('debug logs full demo URL with query, status and error body; never the token', async () => {
  const lines: string[] = [];
  const { client } = setup([ok(), Response.json({ title: 'Bad Request', violations: [{ name: 'state' }] }, { status: 400 })], { demo: true, log: (l) => lines.push(l) });
  await client.request('GET', '/retailer/orders', { query: { page: '1' } });
  await assert.rejects(client.request('GET', '/retailer/shipments/invoices/requests', { query: { state: 'OPEN' } }), BolError);
  assert.equal(lines[0], 'bol GET https://api.bol.com/retailer-demo/orders?page=1 -> 200');
  assert.match(lines[1]!, /^bol GET https:\/\/api\.bol\.com\/retailer-demo\/shipments\/invoices\/requests\?state=OPEN -> 400 .*"name":"state"/);
  assert.ok(!lines.join().includes('tok1') && !lines.join().includes(SECRET));
});
