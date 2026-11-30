import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import { AssetCache } from '../src/assets.ts';
import { loadConfig } from '../src/config.ts';
import { getSettings, openDb } from '../src/db.ts';
import { peekNextNumber } from '../src/numbering.ts';
import { Renderer } from '../src/render/browser.ts';
import { SnapshotStore } from '../src/snapshots.ts';

let renderer: Renderer;
before(async () => { renderer = await Renderer.launch(loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', ...process.env })); });
after(() => renderer.close());

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const FMT = '{YYYY}-{NUMBER:4}';

function setup() {
  const db = openDb(':memory:');
  const config = loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', DATA_DIR: mkdtempSync(join(tmpdir(), 'data-')), INVOICES_DIR: mkdtempSync(join(tmpdir(), 'inv-')) });
  const assets = new AssetCache(db, config.dataDir);
  const server = createApp({ config, db, api: {} as any, renderer, thumbs: { getMany: async () => ({}) }, snapshots: new SnapshotStore(), assets, orderSync: { sync: async () => {} } }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h = { 'sec-fetch-site': 'same-origin' };
  const json = (method: string, path: string, body: unknown) => fetch(base + path, { method, headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const raw = (path: string, type: string, body: Buffer) => fetch(base + path, { method: 'POST', headers: { ...h, 'content-type': type }, body: new Uint8Array(body) });
  const insertInvoice = (n: string) => db.prepare("INSERT INTO invoices (invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES (?,?,?,?,?)").run(n, n, 'x', 1, 'x');
  return { db, config, assets, base, json, raw, insertInvoice, close: () => { server.closeAllConnections(); server.close(); } };
}

test('PUT: format without {NUMBER -> 400, nothing saved', async () => {
  const t = setup();
  const r = await t.json('PUT', '/api/settings', { numberFormat: 'INV-{YYYY}', city: 'Elders' });
  assert.equal(r.status, 400);
  assert.equal(getSettings(t.db).city, '');
  t.close();
});

test('PUT: validation of colour, lengths, extraLines, font; unknown keys ignored', async () => {
  const t = setup();
  for (const bad of [{ accentColor: 'red' }, { city: 'x'.repeat(501) }, { extraLines: Array(7).fill('a') }, { font: 'comic' }, { font: 'custom' }, { nextNumber: 0 }, { nextNumber: 1.5 }, { city: 5 }])
    assert.equal((await t.json('PUT', '/api/settings', bad)).status, 400, JSON.stringify(bad));
  const ok = await t.json('PUT', '/api/settings', { city: '  Utrecht ', accentColor: '#AABBCC', font: 'lora', evil: 1, logoFile: "../../etc/passwd" });
  assert.equal(ok.status, 200);
  const s = getSettings(t.db);
  assert.equal(s.city, 'Utrecht'); assert.equal(s.font, 'lora'); assert.equal(s.logoFile, null);
  t.close();
});

test('PUT: colliding nextNumber -> 409 and nothing saved', async () => {
  const t = setup();
  const y = new Date().getFullYear();
  t.insertInvoice(`${y}-0005`);
  const r = await t.json('PUT', '/api/settings', { nextNumber: 5, city: 'Elders' });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, 'Dit nummer is al gebruikt');
  assert.equal(getSettings(t.db).city, '');
  assert.equal(peekNextNumber(t.db, FMT, new Date(), t.config.tz).value, 1);
  t.close();
});

test('PUT: format change that maps to an existing PDF file name -> 409', async () => {
  const t = setup();
  assert.equal((await t.json('PUT', '/api/settings', { numberFormat: 'F/{NUMBER:4}' })).status, 200);
  t.insertInvoice('F/0001');
  const r = await t.json('PUT', '/api/settings', { numberFormat: 'F-{NUMBER:4}' });
  assert.equal(r.status, 409);
  assert.equal(getSettings(t.db).numberFormat, 'F/{NUMBER:4}');
  assert.equal((await t.json('PUT', '/api/settings', { numberFormat: 'F-{NUMBER:4}', nextNumber: 2 })).status, 200);
  t.close();
});

test('PUT: valid change saved and counter set; GET reflects it', async () => {
  const t = setup();
  const r = await t.json('PUT', '/api/settings', { numberFormat: 'F{NUMBER:3}', nextNumber: 42 });
  assert.equal(r.status, 200);
  assert.equal(getSettings(t.db).numberFormat, 'F{NUMBER:3}');
  const g = await (await fetch(`${t.base}/api/settings`)).json();
  assert.deepEqual(g.next, { scope: 'global', value: 42, formatted: 'F042' });
  assert.ok(g.fonts.some((f: any) => f.id === 'inter' && f.label === 'Inter'));
  assert.equal(g.settings.numberFormat, 'F{NUMBER:3}');
  t.close();
});

test('number-example', async () => {
  const t = setup();
  const q = (f: string, n = '') => fetch(`${t.base}/api/settings/number-example?format=${encodeURIComponent(f)}${n && `&next=${n}`}`).then(async (r) => ({ status: r.status, ...(await r.json()) }));
  assert.deepEqual(await q('X{NUMBER:2}', '7'), { status: 200, formatted: 'X07' });
  const bad = await q('nope');
  assert.equal(bad.status, 400);
  assert.match(bad.error, /NUMBER/);
  const badNext = await q('X{NUMBER:2}', 'abc');
  assert.equal(badNext.status, 400);
  assert.ok(badNext.error);
  t.close();
});

test('logo: stored under generated name, old removed, DELETE clears', async () => {
  const t = setup();
  const r = await t.raw('/api/settings/logo', 'image/png', PNG);
  assert.equal(r.status, 200);
  assert.doesNotMatch(JSON.stringify(await r.json()), /logo-|\//);
  const f1 = getSettings(t.db).logoFile!;
  assert.match(f1, /^logo-[0-9a-f-]{36}\.png$/);
  assert.ok(t.assets.get().logoDataUri?.startsWith('data:image/png'));
  await t.raw('/api/settings/logo', 'image/png', PNG);
  const f2 = getSettings(t.db).logoFile!;
  assert.notEqual(f1, f2);
  assert.ok(!existsSync(join(t.config.dataDir, f1)) && existsSync(join(t.config.dataDir, f2)));
  assert.equal((await fetch(`${t.base}/api/settings/logo`, { method: 'DELETE', headers: { 'sec-fetch-site': 'same-origin' } })).status, 200);
  assert.equal(getSettings(t.db).logoFile, null);
  assert.equal(t.assets.get().logoDataUri, null);
  assert.ok(!readdirSync(t.config.dataDir).some((n) => n.startsWith('logo-')));
  t.close();
});

test('logo: svg accepted; mismatching content type, bad type -> 400; 2 MB -> 413', async () => {
  const t = setup();
  const svg = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  assert.equal((await t.raw('/api/settings/logo', 'image/svg+xml', svg)).status, 200);
  assert.equal((await t.raw('/api/settings/logo', 'image/svg+xml', PNG)).status, 400);
  assert.equal((await t.raw('/api/settings/logo', 'image/png', svg)).status, 400);
  assert.equal((await t.raw('/api/settings/logo', 'text/html', svg)).status, 400);
  assert.equal((await t.raw('/api/settings/logo', 'image/png', Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]))).status, 413);
  t.close();
});

test('font: ttf by magic bytes stored, sets font custom; junk -> 400; 3 MB -> 413', async () => {
  const t = setup();
  const ttf = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(100)]);
  assert.equal((await t.raw('/api/settings/font', 'application/octet-stream', ttf)).status, 200);
  const s = getSettings(t.db);
  assert.equal(s.font, 'custom'); assert.match(s.customFontFile!, /^font-[0-9a-f-]{36}\.ttf$/);
  assert.equal((await t.raw('/api/settings/font', 'application/octet-stream', Buffer.from('hello world'))).status, 400);
  assert.equal((await t.raw('/api/settings/font', 'application/octet-stream', Buffer.concat([ttf, Buffer.alloc(3 * 1024 * 1024)]))).status, 413);
  assert.equal((await t.json('PUT', '/api/settings', { font: 'custom' })).status, 200);
  t.close();
});

test('sample-preview returns a PDF; invalid -> 400; nothing saved', async () => {
  const t = setup();
  const r = await t.json('POST', '/api/settings/sample-preview', { companyName: 'Eigen BV', accentColor: '#112233', font: 'lora' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  assert.equal(getSettings(t.db).companyName, '');
  assert.equal((await t.json('POST', '/api/settings/sample-preview', { accentColor: 'nope' })).status, 400);
  t.close();
});
