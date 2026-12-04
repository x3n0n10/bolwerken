import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThumbnailCache } from '../src/images.ts';

const PNG = Buffer.from('pngbytes');
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'thumbs-')); dirs.push(d); return d; };
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
function setup(fetchImpl?: (url: string) => Promise<Response>) {
  const dir = tmp();
  const calls = { api: 0, fetch: 0, raster: 0, mime: '' };
  const api = { getPrimaryImageUrl: async () => { calls.api++; return 'https://example.com/i.jpg?token=secret'; } };
  const renderer = { rasterize: async (_b: Buffer, mime: string, px: number) => { calls.raster++; calls.mime = mime; assert.equal(px, 160); return PNG; } };
  const f = async (url: any) => { calls.fetch++; return (fetchImpl ?? (async () => new Response('img', { headers: { 'content-type': 'image/jpeg' } })))(String(url)); };
  const cache = new ThumbnailCache({ dir, api: api as any, renderer: renderer as any, fetch: f as any });
  return { dir, calls, cache };
}

test('miss downloads, rasterizes, writes, returns data URI; then disk hit makes no calls', async () => {
  const { dir, calls, cache } = setup();
  const uri = await cache.get('12345678');
  assert.equal(uri, `data:image/png;base64,${PNG.toString('base64')}`);
  assert.equal(calls.mime, 'image/jpeg');
  assert.ok(existsSync(join(dir, '12345678.png')));
  const before = { ...calls };
  assert.equal(await cache.get('12345678'), uri);
  assert.deepEqual(calls, before);
});

test('unsafe key is refused', async () => {
  const { calls, cache } = setup();
  for (const k of ['../x', '', 'a/b', 'a.b', 'x'.repeat(65)]) assert.equal(await cache.get(k, 'https://example.com/i.jpg'), null);
  assert.equal(calls.api + calls.fetch, 0);
});

test('explicit url skips the resolver', async () => {
  const { dir, calls, cache } = setup();
  let fetched = '';
  const c = new ThumbnailCache({ dir, renderer: { rasterize: async () => PNG } as any,
    fetch: (async (url: any) => { fetched = String(url); return new Response('img', { headers: { 'content-type': 'image/jpeg' } }); }) as any });
  assert.equal(await c.get('woo-p501', 'https://shop.example.com/a.jpg'), `data:image/png;base64,${PNG.toString('base64')}`);
  assert.equal(fetched, 'https://shop.example.com/a.jpg');
  assert.ok(existsSync(join(dir, 'woo-p501.png')));
  assert.equal(await c.get('woo-p502'), null); // no url and no resolver: no image
  assert.equal(await cache.get('woo-p503', 'file:///etc/passwd'), null);
  assert.equal(calls.api + calls.fetch, 0);
});

test('failed downloads -> null, no file', async () => {
  const bad: Record<string, () => Promise<Response>> = {
    status: async () => new Response('x', { status: 404, headers: { 'content-type': 'image/png' } }),
    type: async () => new Response('x', { headers: { 'content-type': 'text/html' } }),
    clen: async () => new Response('x', { headers: { 'content-type': 'image/png', 'content-length': String(6 * 1024 * 1024) } }),
    body: async () => new Response(Buffer.alloc(6 * 1024 * 1024), { headers: { 'content-type': 'image/png' } }),
    throw: async () => { throw new Error('boom'); },
  };
  for (const [k, fn] of Object.entries(bad)) {
    const { dir, cache } = setup(fn);
    assert.equal(await cache.get('12345678'), null, k);
    assert.deepEqual(readdirSync(dir), [], k);
  }
});

test('non-http(s) url and null url -> null', async () => {
  const dir = tmp();
  let fetched = 0;
  for (const url of ['file:///etc/passwd', null]) {
    const c = new ThumbnailCache({ dir, api: { getPrimaryImageUrl: async () => url } as any, renderer: {} as any, fetch: (async () => { fetched++; }) as any });
    assert.equal(await c.get('12345678'), null);
  }
  assert.equal(fetched, 0);
});

test('log does not leak query string', async () => {
  const { cache } = setup(async () => { throw new Error('boom https://example.com/i.jpg?token=secret'); });
  const logs: string[] = [];
  const orig = console.error; console.error = (...a) => { logs.push(a.join(' ')); };
  try { await cache.get('12345678'); } finally { console.error = orig; }
  assert.ok(logs.length);
  assert.ok(!logs.join('').includes('secret'));
});

test('getMany dedupes, shares in-flight, caps concurrency at 4, omits failures', async () => {
  const dir = tmp();
  let inflight = 0, max = 0; const seen: Record<string, number> = {};
  const api = { getPrimaryImageUrl: async (ean: string) => { seen[ean] = (seen[ean] ?? 0) + 1; inflight++; max = Math.max(max, inflight); await new Promise((r) => setTimeout(r, 10)); inflight--; return ean === '10000009' ? null : 'https://example.com/i.png'; } };
  const cache = new ThumbnailCache({ dir, api: api as any, renderer: { rasterize: async () => PNG } as any,
    fetch: (async () => new Response('i', { headers: { 'content-type': 'image/png' } })) as any });
  const eans = Array.from({ length: 10 }, (_, i) => `1000000${i}`);
  const [a, b] = await Promise.all([cache.getMany([...eans, ...eans]), cache.getMany(['10000001'])]);
  assert.equal(max, 4);
  assert.ok(Object.values(seen).every((n) => n === 1));
  assert.equal(Object.keys(a).length, 9);
  assert.ok(!('10000009' in a));
  assert.equal(b['10000001'], a['10000001']);
});

test('slot handoff: cap of 4 holds while new callers arrive as slots free up', async () => {
  let inflight = 0, max = 0;
  const api = { getPrimaryImageUrl: async () => { inflight++; max = Math.max(max, inflight); await new Promise((r) => setTimeout(r, 10)); inflight--; return null; } };
  const cache = new ThumbnailCache({ dir: tmp(), api: api as any, renderer: {} as any });
  const ps: Promise<unknown>[] = [];
  for (let i = 0; i < 20; i++) { ps.push(cache.get(`2000000${String(i).padStart(2, '0')}`)); await new Promise((r) => setTimeout(r, 3)); }
  await Promise.all(ps);
  assert.ok(max <= 4, `max ${max}`);
});

test('memory hit skips disk; no-image EAN is negative-cached', async () => {
  const { dir, calls, cache } = setup();
  const uri = await cache.get('12345678');
  rmSync(join(dir, '12345678.png'));
  assert.equal(await cache.get('12345678'), uri);
  let n = 0;
  const c = new ThumbnailCache({ dir: tmp(), api: { getPrimaryImageUrl: async () => { n++; return null; } } as any, renderer: {} as any });
  assert.equal(await c.get('87654321'), null);
  assert.equal(await c.get('87654321'), null);
  assert.equal(n, 1);
  assert.equal(calls.api, 1);
});
