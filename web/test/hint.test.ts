import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitingHint } from '../src/hint.ts';

test('waitingHint handles zero, one and many', () => {
  assert.equal(waitingHint(0), '');
  assert.equal(waitingHint(1), '1 bestelling wacht op een factuur');
  assert.equal(waitingHint(7), '7 bestellingen wachten op een factuur');
});
