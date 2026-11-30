import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitBol } from '../src/bol.ts';

test('splitBol puts each word-initial bol at an odd index', () => {
  assert.deepEqual(splitBol('Bolwerken'), ['', 'Bol', 'werken']);
  assert.deepEqual(splitBol('Zie het bol-dashboard via bol.com.'), ['Zie het ', 'bol', '-dashboard via ', 'bol', '.com.']);
  assert.deepEqual(splitBol('symbool'), ['symbool']);
});
