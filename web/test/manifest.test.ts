import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
const html = readFileSync('index.html', 'utf8');

test('manifest basics', () => {
  assert.equal(manifest.name, 'Bolwerken');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
});
test('manifest icons exist, incl. maskable and 512', () => {
  for (const i of manifest.icons) assert.ok(existsSync(`public/${i.src.replace(/^\//, '')}`), i.src);
  assert.equal(manifest.icons.filter((i: any) => i.purpose === 'maskable').length, 1);
  assert.ok(manifest.icons.some((i: any) => i.sizes === '512x512'));
});
test('index.html home-screen meta', () => {
  for (const s of [
    'viewport-fit=cover',
    'apple-mobile-web-app-capable',
    'apple-mobile-web-app-title" content="Bolwerken"',
    'apple-mobile-web-app-status-bar-style" content="default"',
    'media="(prefers-color-scheme: light)"',
    'media="(prefers-color-scheme: dark)"',
  ]) assert.ok(html.includes(s), s);
  assert.match(html, /rel="manifest"[^>]*crossorigin="use-credentials"|crossorigin="use-credentials"[^>]*rel="manifest"/);
  assert.match(html, /rel="apple-touch-icon"[^>]*href="\/icon-180\.png"|href="\/icon-180\.png"[^>]*rel="apple-touch-icon"/);
});
