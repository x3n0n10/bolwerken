import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import type { Platform, Platforms } from '../src/platforms.ts';
import { AssetCache } from '../src/assets.ts';
import { loadConfig } from '../src/config.ts';
import { DEFAULTS, getSettings, openDb, saveSettings } from '../src/db.ts';
import { localDate } from '../src/format.ts';
import { numberingState } from '../src/orderIndex.ts';
import { BOL_LABELS } from '../src/bol/platform.ts';
import { markSynced } from '../src/bol/sync.ts';
import { Renderer } from '../src/render/browser.ts';
import { SnapshotStore } from '../src/snapshots.ts';

let renderer: Renderer;
before(async () => { renderer = await Renderer.launch(loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', ...process.env })); });
after(() => renderer.close());

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');

function setup(platforms: Platforms = { bol: { labels: BOL_LABELS } as Platform, woo: {} as Platform }, r: Renderer = renderer) {
  const db = openDb(':memory:');
  const config = loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', DATA_DIR: mkdtempSync(join(tmpdir(), 'data-')), INVOICES_DIR: mkdtempSync(join(tmpdir(), 'inv-')) });
  const assets = new AssetCache(db, config.dataDir);
  const server = createApp({ config, db, renderer: r, platforms, snapshots: new SnapshotStore(), assets }).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h = { 'sec-fetch-site': 'same-origin' };
  const json = (method: string, path: string, body: unknown) => fetch(base + path, { method, headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const raw = (path: string, type: string, body: Buffer) => fetch(base + path, { method: 'POST', headers: { ...h, 'content-type': type }, body: new Uint8Array(body) });
  return { db, config, assets, base, json, raw, close: () => { server.closeAllConnections(); server.close(); } };
}

test('PUT: format without {NUMBER -> 400, nothing saved', async () => {
  const t = setup();
  const r = await t.json('PUT', '/api/settings', { platforms: { bol: { numberFormat: 'INV-{YYYY}' } }, city: 'Elders' });
  assert.equal(r.status, 400);
  assert.equal(getSettings(t.db).city, '');
  t.close();
});

test('PUT: validation of colour, lengths, extraLines, font; unknown keys ignored', async () => {
  const t = setup();
  for (const bad of [{ accentColor: 'red' }, { city: 'x'.repeat(501) }, { extraLines: Array(7).fill('a') }, { font: 'comic' }, { font: 'custom' }, { city: 5 }])
    assert.equal((await t.json('PUT', '/api/settings', bad)).status, 400, JSON.stringify(bad));
  const ok = await t.json('PUT', '/api/settings', { city: '  Utrecht ', accentColor: '#AABBCC', font: 'lora', evil: 1, logoFile: "../../etc/passwd" });
  assert.equal(ok.status, 200);
  const s = getSettings(t.db);
  assert.equal(s.city, 'Utrecht'); assert.equal(s.font, 'lora'); assert.equal(s.logoFile, null);
  t.close();
});

test('PUT: valid change saved; GET reflects it', async () => {
  const t = setup();
  const r = await t.json('PUT', '/api/settings', { platforms: { bol: { numberFormat: 'F{YY}{NUMBER:3}' } } });
  assert.equal(r.status, 200);
  assert.equal(getSettings(t.db).platforms.bol.numberFormat, 'F{YY}{NUMBER:3}');
  const g = await (await fetch(`${t.base}/api/settings`)).json();
  assert.ok(g.fonts.some((f: any) => f.id === 'inter' && f.label === 'Inter'));
  assert.equal(g.settings.platforms.bol.numberFormat, 'F{YY}{NUMBER:3}');
  t.close();
});

test('number-example', async () => {
  const t = setup();
  const q = (f: string) => fetch(`${t.base}/api/settings/number-example?format=${encodeURIComponent(f)}`).then(async (r) => ({ status: r.status, ...(await r.json()) }));
  assert.deepEqual(await q('X{YYYY}-{NUMBER:2}'), { status: 200, formatted: `X${localDate(new Date().toISOString(), t.config.tz).slice(0, 4)}-100` });
  const bad = await q('nope');
  assert.equal(bad.status, 400);
  assert.match(bad.error, /NUMBER/);
  t.close();
});

// markSynced on a fresh index sets coverage_start = today - 89 days
const cover = (db: any, today: string) => markSynced(db, today);

test('GET returns numbering state, no next', async () => {
  const t = setup();
  cover(t.db, '2026-06-02');
  const g = await (await fetch(`${t.base}/api/settings`)).json();
  assert.deepEqual(g.numbering.bol, { coverageStart: '2026-03-05', offsetYear: 2026, offset: null });
  assert.equal(g.numbering.woo.coverageStart, null);
  assert.equal('next' in g, false);
  t.close();
});

test('PUT ordersBefore: stored with settings; invalid or not needed -> 400', async () => {
  const t = setup();
  assert.equal((await t.json('PUT', '/api/settings', { ordersBefore: 5, platform: 'bol' })).status, 400); // no offsetYear yet
  cover(t.db, '2026-06-02');
  const r = await t.json('PUT', '/api/settings', { ordersBefore: 87, platform: 'bol', offsetYear: 2026, city: 'Utrecht' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).numbering.bol.offset, 87);
  assert.equal(numberingState(t.db, 'bol').offset, 87);
  for (const bad of [-1, 1.5, '3', null])
    assert.equal((await t.json('PUT', '/api/settings', { ordersBefore: bad, platform: 'bol', offsetYear: 2026, city: 'Elders' })).status, 400, String(bad));
  for (const body of [{ ordersBefore: 9, platform: 'bol', city: 'Elders' }, { ordersBefore: 9, platform: 'bol', offsetYear: 2025, city: 'Elders' }])
    assert.equal((await t.json('PUT', '/api/settings', body)).status, 409);
  assert.equal(getSettings(t.db).city, 'Utrecht');
  assert.equal(numberingState(t.db, 'bol').offset, 87);
  t.close();
});

test('number-example: current year, sequence 100; format without year -> 400', async () => {
  const t = setup();
  const q = (f: string) => fetch(`${t.base}/api/settings/number-example?format=${encodeURIComponent(f)}`);
  assert.deepEqual(await (await q('F{YYYY}-{NUMBER:4}')).json(), { formatted: `F${localDate(new Date().toISOString(), t.config.tz).slice(0, 4)}-0100` });
  assert.equal((await q('F{NUMBER:4}')).status, 400);
  t.close();
});

test('getSettings falls back to the default format when the stored one has no year', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO settings (key, value) VALUES ('numberFormat', ?)").run(JSON.stringify('INV-{NUMBER:4}'));
  assert.equal(getSettings(db).platforms.bol.numberFormat, DEFAULTS.platforms.bol.numberFormat);
});

test('identical formats are refused', async () => {
  const t = setup();
  for (const platforms of [{ woo: { numberFormat: '{YYYY}-{NUMBER:4}' } }, { bol: { numberFormat: 'W{YYYY}-{NUMBER:4}' } },
    { woo: { numberFormat: '{YYYY}/{NUMBER:4}' } }]) { // same file name as bol's {YYYY}-{NUMBER:4}
    const r = await t.json('PUT', '/api/settings', { platforms, city: 'Elders' });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, 'Elk platform heeft een eigen nummerformaat nodig');
  }
  assert.equal(getSettings(t.db).city, '');
  t.close();
});

test('formats are compared only for enabled platforms, and only when edited', async () => {
  const t = setup({ bol: {} as Platform });
  assert.equal((await t.json('PUT', '/api/settings', { platforms: { woo: { numberFormat: '{YYYY}-{NUMBER:4}' } } })).status, 200);
  t.close();
  const u = setup();
  saveSettings(u.db, { platforms: { bol: { numberFormat: '{YYYY}-{NUMBER:4}', paymentLine: '' }, woo: { numberFormat: '{YYYY}-{NUMBER:4}', paymentLine: '' }, vinted: { numberFormat: '{YYYY}-{NUMBER:4}', paymentLine: '' } } });
  assert.equal((await u.json('PUT', '/api/settings', { city: 'Elders' })).status, 200);
  u.close();
});

test('woo format is saved and used', async () => {
  const t = setup();
  const r = await t.json('PUT', '/api/settings', { platforms: { woo: { numberFormat: 'WC{YY}{NUMBER:3}', paymentLine: 'Via de shop' } } });
  assert.equal(r.status, 200);
  const s = getSettings(t.db).platforms;
  assert.deepEqual(s.woo, { numberFormat: 'WC{YY}{NUMBER:3}', paymentLine: 'Via de shop' });
  assert.deepEqual(s.bol, DEFAULTS.platforms.bol);
  assert.equal((await t.json('PUT', '/api/settings', { platforms: { woo: { numberFormat: 'WC{NUMBER:3}' } } })).status, 400);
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

test('sample-preview of a woo-only setup uses the Woo labels, payment line and number format', async () => {
  let html = '';
  const stub = { renderPdf: async (h: string) => { html = h; return Buffer.from('%PDF-'); } } as unknown as Renderer;
  const t = setup({ woo: { labels: { order: 'Bestelnummer webshop', code: 'Artikelcode' } } as Platform }, stub);
  try {
    assert.equal((await t.json('POST', '/api/settings/sample-preview', {})).status, 200);
    const year = localDate(new Date().toISOString(), t.config.tz).slice(0, 4);
    for (const s of ['Bestelnummer webshop', 'Artikelcode', 'Betaald via iDEAL', `W${year}-0100`]) assert.ok(html.includes(s), s);
    for (const s of ['Bestelnummer bol', 'EAN', 'bol.com']) assert.ok(!html.includes(s), s);
  } finally { t.close(); }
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
