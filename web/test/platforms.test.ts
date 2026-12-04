import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPlatform, isPlatform, PLATFORMS, readPlatform, savePlatform } from '../src/platforms.ts';

test('saved platform that is not enabled falls back to the first enabled', () => {
  const store = (v: string | null) => ({ getItem: () => v });
  assert.equal(readPlatform(['bol'], store('woo')), 'bol');
  assert.equal(readPlatform(['bol', 'woo'], store('woo')), 'woo');
  assert.equal(readPlatform(['woo'], store(null)), 'woo');
  assert.equal(readPlatform(['woo', 'bol'], { getItem: () => { throw new Error('blocked'); } }), 'woo');
});

test('savePlatform survives a storage that throws', () => {
  const m = new Map<string, string>();
  savePlatform('woo', { setItem: (k, v) => void m.set(k, v) });
  assert.equal(m.get('platform'), 'woo');
  assert.doesNotThrow(() => savePlatform('bol', { setItem: () => { throw new Error('quota'); } }));
});

test('applyPlatform sets data-platform', () => {
  const root = { dataset: {} as Record<string, string | undefined> };
  applyPlatform('woo', root);
  assert.equal(root.dataset.platform, 'woo');
});

test('every platform has a letter and badge', () => {
  for (const p of PLATFORMS) {
    assert.equal(p.letter.length, 1);
    assert.equal(p.badge, `bg-${p.id}/15 text-${p.id}`);
  }
});

test('usePlatformTheme ignores ids that are not platforms', () => {
  assert.ok(isPlatform('woo'));
  assert.ok(!isPlatform('nope'));
});
