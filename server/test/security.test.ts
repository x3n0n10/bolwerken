import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp, type Services } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { openDb, type Db } from '../src/db.ts';

const config = loadConfig({ BOL_CLIENT_ID: 'id', BOL_CLIENT_SECRET: 's' });
const db = openDb(':memory:');
const services = { platforms: {} } as unknown as Services; // routes are not exercised here
const server = createApp({ config, db, ...services }).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());

const post = (headers: Record<string, string>) => fetch(`${base}/api/x`, { method: 'POST', headers });

test('POST with Sec-Fetch-Site: cross-site -> 403', async () => {
  assert.equal((await post({ 'sec-fetch-site': 'cross-site' })).status, 403);
});
test('POST with Sec-Fetch-Site: same-origin passes', async () => {
  assert.notEqual((await post({ 'sec-fetch-site': 'same-origin' })).status, 403);
});
test('POST without Sec-Fetch-Site: Origin host must match Host', async () => {
  const host = new URL(base).host;
  assert.notEqual((await post({ origin: `http://${host}` })).status, 403);
  assert.equal((await post({ origin: 'http://evil.example.com' })).status, 403);
  assert.equal((await post({ origin: 'not a url' })).status, 403);
});
test('POST honours x-forwarded-host via trust proxy', async () => {
  assert.notEqual((await post({ origin: 'https://inv.example.com', 'x-forwarded-host': 'inv.example.com' })).status, 403);
});
test('GET is never blocked by csrfGuard', async () => {
  assert.notEqual((await fetch(`${base}/healthz`, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
});
test('security headers', async () => {
  const r = await fetch(`${base}/healthz`);
  assert.match(r.headers.get('content-security-policy')!, /default-src 'self'/);
  assert.match(r.headers.get('content-security-policy')!, /frame-ancestors 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});
test('unmatched /api GET -> 404 JSON', async () => {
  const r = await fetch(`${base}/api/nope`);
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { error: 'Niet gevonden' });
});
test('GET /healthz -> 200 {ok:true}', async () => {
  const r = await fetch(`${base}/healthz`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
});
test('GET /healthz -> 500 when db throws', async () => {
  const s = createApp({ config, ...services, db: { prepare: () => { throw new Error('x'); } } as unknown as Db }).listen(0);
  const r = await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/healthz`);
  s.close();
  assert.equal(r.status, 500);
});
