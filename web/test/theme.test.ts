import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { uploadStatus } from '../src/uploadStatus.ts';
import { themeColor } from '../src/appearance.ts';

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(p) ? [p] : [];
});

test('no hard-coded palette colours left in src', () => {
  const re = /\b(?:bg|text|border|ring|from|to)-(?:slate|blue|amber|red|green|gray)-\d{2,3}\b/g;
  const hits = walk('src').flatMap((f) => (readFileSync(f, 'utf8').match(re) ?? []).map((m) => `${f}: ${m}`));
  assert.deepEqual(hits, []);
});
test('upload status chips use tokens', () => {
  assert.deepEqual(uploadStatus('success'), ['Geüpload', 'bg-ok/15 text-ok']);
  assert.deepEqual(uploadStatus('failed'), ['Mislukt', 'bg-err/15 text-err']);
  assert.deepEqual(uploadStatus('processing'), ['Bezig', 'bg-warn/15 text-warn']);
  assert.deepEqual(uploadStatus('none'), ['Niet geüpload', 'bg-muted/15 text-muted']);
  assert.deepEqual(uploadStatus('weird'), ['weird', 'bg-muted/15 text-muted']);
});

test('woo hero status bar colour', () => {
  assert.equal(themeColor('light', true, 'woo'), '#7f54b3');
  assert.equal(themeColor('dark', true, 'woo'), '#563482');
  assert.equal(themeColor('light', false, 'woo'), '#f4f5fa');
  assert.equal(themeColor('light', true, 'bol'), '#0000c8');
});
