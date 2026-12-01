import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTheme, readTheme, saveTheme, themeColor } from '../src/appearance.ts';

const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

test('readTheme falls back to system for missing, unknown or unreadable values', () => {
  assert.equal(readTheme(store()), 'system');
  assert.equal(readTheme(store({ theme: 'dark' })), 'dark');
  assert.equal(readTheme(store({ theme: 'purple' })), 'system');
  assert.equal(readTheme({ getItem: () => { throw new Error('blocked'); } }), 'system');
});

test('applyTheme sets data-theme only for a forced choice', () => {
  const root = { dataset: {} as Record<string, string | undefined> };
  applyTheme('light', root);
  assert.equal(root.dataset.theme, 'light');
  applyTheme('system', root);
  assert.equal('theme' in root.dataset, false);
});

test('saveTheme stores the choice and survives a storage that throws', () => {
  const s = store();
  const root = { dataset: {} as Record<string, string | undefined> };
  saveTheme('dark', s, root);
  assert.equal(s.m.get('theme'), 'dark');
  saveTheme('system', s, root);
  assert.equal(s.m.has('theme'), false);
  assert.doesNotThrow(() => saveTheme('light', { setItem: () => { throw new Error('quota'); }, removeItem: () => {} }, root));
  assert.equal(root.dataset.theme, 'light');
});

test('themeColor picks the status bar colour per scheme and page', () => {
  assert.equal(themeColor('light', false), '#f4f5fa');
  assert.equal(themeColor('dark', false), '#0b0c14');
  assert.equal(themeColor('light', true), '#0000c8');
  assert.equal(themeColor('dark', true), '#12129a');
});
