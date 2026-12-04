import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateFormat, formatInvoiceNumber, countsPerDay } from '../src/numbering.ts';

const F = 'F{YYYY}-{NUMBER:4}';

test('formatInvoiceNumber', () => {
  assert.equal(formatInvoiceNumber(F, 1, '2026-01-01'), 'F2026-0001');
  assert.equal(formatInvoiceNumber('{YY}{NUMBER:4}', 17, '2026-01-01'), '260017');
  assert.equal(formatInvoiceNumber('{YYYY}{NUMBER:3}', 1234, '2026-01-01'), '20261234');
  assert.throws(() => formatInvoiceNumber('F{YYYY}', 1, '2026-01-01'), /NUMBER/);
});

test('validateFormat', () => {
  assert.match(validateFormat('F{YYYY}')!, /NUMBER/);
  assert.match(validateFormat('{YYYY}{NUMBER:2}{NUMBER:2}')!, /NUMBER/);
  assert.match(validateFormat('F {NUMBER:4}')!, /teken/);
  assert.match(validateFormat('F{NUMBER:4}.')!, /teken/);
  assert.match(validateFormat('{YYYY}F{NUMBER:0}')!, /NUMBER/);
  assert.match(validateFormat('{YYYY}F{NUMBER:11}')!, /NUMBER/);
  assert.match(validateFormat('{FOO}{NUMBER:4}')!, /FOO/);
  assert.match(validateFormat('{NUMBER:4}{')!, /teken/);
  for (const f of ['F{YYYY}{YYYY}-{NUMBER:4}', '{YY}{YY}{NUMBER:4}', '{YYYY}-{YY}-{NUMBER:4}']) assert.match(validateFormat(f)!, /jaartal/);
  assert.equal(validateFormat('INV-{NUMBER:5}'), 'Het formaat moet een jaartal ({YYYY} of {YY}) bevatten.');
  assert.equal(validateFormat('F{YYYY}/{NUMBER:4}'), null);
  assert.equal(validateFormat('{YY}_{NUMBER:10}'), null);
});

test('day placeholders', () => {
  assert.equal(formatInvoiceNumber('V{YYYY}-{MM}{DD}{NUMBER:3}', 2, '2026-12-02'), 'V2026-1202002');
  assert.equal(formatInvoiceNumber('{YY}{MM}-{NUMBER:2}', 7, '2026-03-09'), '2603-07');
  assert.equal(countsPerDay('V{YYYY}-{MM}{DD}{NUMBER:3}'), true);
  assert.equal(countsPerDay('W{YYYY}-{NUMBER:4}'), false);
  assert.match(validateFormat('{YYYY}{DD}{NUMBER:3}')!, /\{MM\}/);
  assert.match(validateFormat('{YYYY}{MM}{MM}{NUMBER:3}')!, /één/);
});
