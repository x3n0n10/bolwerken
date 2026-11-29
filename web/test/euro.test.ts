import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEuro } from '../src/euro.ts';

test('parseEuro accepts comma or dot, rejects junk', () => {
  assert.equal(parseEuro('4,95'), 495);
  assert.equal(parseEuro('4.95'), 495);
  assert.equal(parseEuro(' € 5 '), 500);
  assert.equal(parseEuro('0,1'), 10);
  assert.equal(parseEuro(''), null);
  assert.equal(parseEuro('abc'), undefined);
  assert.equal(parseEuro('-1'), undefined);
  assert.equal(parseEuro('1.234,56'), undefined);
});
