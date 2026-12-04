import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEuro, computeTotals, invoiceTotals, isDiscounted, shippedLineTotal, showsDiscount, shownUnitPrice } from '../src/money.ts';
import { formatEuro, formatDate, localDate } from '../src/format.ts';

test('computeTotals: VAT from VAT-inclusive prices, rounded on the total only', () => {
  assert.deepEqual(computeTotals([{ quantity: 1, unitPrice: 12100 }]), { total: 12100, vat: 2100, subtotal: 10000 });
  assert.deepEqual(computeTotals([{ quantity: 1, unitPrice: 1000 }]), { total: 1000, vat: 174, subtotal: 826 });
  assert.deepEqual(computeTotals([{ quantity: 3, unitPrice: 333 }, { quantity: 1, unitPrice: 1 }]), { total: 1000, vat: 174, subtotal: 826 });
  assert.deepEqual(computeTotals([]), { total: 0, vat: 0, subtotal: 0 });
});

test('formatDate: bare date is a calendar date in any tz', () => {
  assert.equal(formatDate('2026-03-01', 'Pacific/Auckland'), '1-3-2026');
  assert.equal(formatDate('2026-03-01', 'America/Los_Angeles'), '1-3-2026');
});

test('formatEuro / formatDate', () => {
  assert.equal(formatEuro(123456), '€\u00a01.234,56');
  assert.equal(formatDate('2026-03-01T12:00:00Z', 'Europe/Amsterdam'), '1-3-2026');
  assert.equal(formatDate(new Date('2026-12-31T23:30:00Z'), 'Europe/Amsterdam'), '1-1-2027');
});

test('localDate rolls late UTC evening to the next Amsterdam day', () => {
  assert.equal(localDate('2026-11-04T23:30:00Z', 'Europe/Amsterdam'), '2026-11-05');
  assert.equal(localDate('2026-11-04T23:30:00Z', 'UTC'), '2026-11-04');
});

test('discounts: line total and shown unit price follow bol totalPrice, also on partial shipment', () => {
  const plain = { quantity: 3, quantityShipped: 2, unitPrice: 1000, totalPrice: 3000 };
  assert.equal(isDiscounted(plain), false);
  assert.deepEqual([shippedLineTotal(plain), shownUnitPrice(plain)], [2000, 1000]);
  const full = { quantity: 2, quantityShipped: 2, unitPrice: 1299, totalPrice: 2398 };
  assert.equal(isDiscounted(full), true);
  assert.deepEqual([shippedLineTotal(full), shownUnitPrice(full)], [2398, 1199]);
  const partial = { quantity: 3, quantityShipped: 2, unitPrice: 1000, totalPrice: 2500 }; // 2500*2/3 = 1666.67
  assert.deepEqual([shippedLineTotal(partial), shownUnitPrice(partial)], [1667, 834]);
  assert.equal(shownUnitPrice({ ...partial, quantityShipped: 0 }), 833);
  assert.equal(invoiceTotals([plain, full, partial]).total, 2000 + 2398 + 1667);
});

test('charges count toward total and VAT', () => {
  const item = { quantity: 1, quantityShipped: 1, unitPrice: 2495, totalPrice: 2495 };
  assert.deepEqual(invoiceTotals([item], [{ amount: 495 }]), { total: 2990, vat: 519, subtotal: 2471 });
  assert.equal(invoiceTotals([item], [{ amount: -500 }]).total, 1995);
});

test('outsideVat charges are added after the VAT base', () => {
  const item = { quantity: 1, quantityShipped: 1, unitPrice: 2795, totalPrice: 2795 };
  assert.deepEqual(invoiceTotals([item], [{ amount: 595, outsideVat: true }]), { subtotal: 2310, vat: 485, total: 3390 });
});

test('parseEuro: comma or dot decimals to cents, junk to null', () => {
  assert.equal(parseEuro('12,50'), 1250);
  assert.equal(parseEuro('12.50'), 1250);
  assert.equal(parseEuro(' 12 '), 1200);
  assert.equal(parseEuro('0,5'), 50);
  for (const bad of ['', 'abc', '-1', '1,234', '1,']) assert.equal(parseEuro(bad), null);
});

test('rounding is not shown as a discount', () => {
  const item = (unitPrice: number, totalPrice: number, quantity: number) => ({ unitPrice, totalPrice, quantity, quantityShipped: quantity });
  assert.equal(showsDiscount(item(333, 1000, 3)), false); // 3 for €10,00: unit price rounded
  assert.equal(showsDiscount(item(1000, 1000, 1)), false);
  assert.equal(showsDiscount(item(1000, 900, 1)), true); // real discount
  assert.equal(showsDiscount(item(500, 900, 2)), true);
});
