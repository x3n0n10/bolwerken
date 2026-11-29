import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, transaction } from '../src/db.ts';
import { validateFormat, formatInvoiceNumber, counterScope, parseInvoiceNumber, peekNextNumber, wouldCollide, setNextValue } from '../src/numbering.ts';

const tz = 'Europe/Amsterdam';
const d = (s: string) => new Date(s);
const F = 'F{YYYY}-{NUMBER:4}';

test('formatInvoiceNumber', () => {
  assert.equal(formatInvoiceNumber(F, 1, d('2026-03-01'), tz), 'F2026-0001');
  assert.equal(formatInvoiceNumber('{YY}{NUMBER:4}', 17, d('2026-03-01'), tz), '260017');
  assert.equal(formatInvoiceNumber('{NUMBER:3}', 1234, d('2026-03-01'), tz), '1234');
});

test('counterScope', () => {
  assert.equal(counterScope(F, d('2026-12-31T23:30:00Z'), tz), '2027');
  assert.equal(counterScope('INV-{NUMBER:5}', d('2026-01-01'), tz), 'global');
});

test('validateFormat', () => {
  assert.match(validateFormat('F{YYYY}')!, /NUMBER/);
  assert.match(validateFormat('{NUMBER:2}{NUMBER:2}')!, /NUMBER/);
  assert.match(validateFormat('F {NUMBER:4}')!, /teken/);
  assert.match(validateFormat('F{NUMBER:4}.')!, /teken/);
  assert.match(validateFormat('F{NUMBER:0}')!, /NUMBER/);
  assert.match(validateFormat('F{NUMBER:11}')!, /NUMBER/);
  assert.match(validateFormat('{FOO}{NUMBER:4}')!, /FOO/);
  assert.match(validateFormat('{NUMBER:4}{')!, /teken/);
  for (const f of ['F{YYYY}{YYYY}-{NUMBER:4}', '{YY}{YY}{NUMBER:4}', '{YYYY}-{YY}-{NUMBER:4}']) assert.match(validateFormat(f)!, /jaartal/);
  assert.equal(validateFormat('F{YYYY}/{NUMBER:4}'), null);
  assert.equal(validateFormat('{YY}_{NUMBER:10}'), null);
});

test('parseInvoiceNumber', () => {
  assert.deepEqual(parseInvoiceNumber(F, 'F2026-0042'), { year: 2026, n: 42 });
  assert.deepEqual(parseInvoiceNumber('{YY}{NUMBER:4}', '260042'), { year: 2026, n: 42 });
  assert.deepEqual(parseInvoiceNumber('INV/{NUMBER:3}', 'INV/12345'), { n: 12345 });
  assert.equal(parseInvoiceNumber(F, 'G2026-0042'), null);
  assert.equal(parseInvoiceNumber(F, 'F2026-42'), null);
});

test('peekNextNumber / setNextValue / wouldCollide, inside a transaction', () => {
  const db = openDb(':memory:');
  assert.deepEqual(peekNextNumber(db, F, d('2026-03-01'), tz), { scope: '2026', value: 1, formatted: 'F2026-0001' });
  setNextValue(db, '2026', 7);
  assert.deepEqual(transaction(db, () => peekNextNumber(db, F, d('2026-03-01'), tz)), { scope: '2026', value: 7, formatted: 'F2026-0007' });
  transaction(db, () => setNextValue(db, '2026', 8));
  assert.equal(peekNextNumber(db, F, d('2026-03-01'), tz).value, 8);
  db.prepare('INSERT INTO invoices (invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES (?,?,?,?,?)')
    .run('F2026-0005', 'O1', 'Jan Voorbeeld', 100, '2026-01-01');
  assert.equal(wouldCollide(db, F, 5, d('2026-03-01'), tz), true);
  assert.equal(wouldCollide(db, F, 6, d('2026-03-01'), tz), false);
  assert.equal(wouldCollide(db, F, 1, d('2027-03-01'), tz), false);
  // same PDF file name: F2026/0005 and F2026-0005 both map to F2026-0005.pdf
  assert.equal(wouldCollide(db, 'F{YYYY}/{NUMBER:4}', 5, d('2026-03-01'), tz), true);
  db.prepare('INSERT INTO invoices (invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES (?,?,?,?,?)')
    .run('260009', 'O2', 'Jan Voorbeeld', 100, '2026-01-01');
  assert.equal(wouldCollide(db, '{YY}{NUMBER:4}', 9, d('2026-03-01'), tz), true);
  assert.equal(wouldCollide(db, '{YY}{NUMBER:4}', 10, d('2026-03-01'), tz), false);
  assert.equal(wouldCollide(db, '{YY}{NUMBER:4}', 1, d('2027-03-01'), tz), false);
  assert.throws(() => formatInvoiceNumber('F{YYYY}', 1, d('2026-03-01'), tz), /NUMBER/);
});
