import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, type Db } from '../src/db.ts';
import {
  addDays, upsertOrders, numberingState as ns, setOffset as so, orderSequence as seq, sequenceAt, setCoverageStart, getMeta,
  IndexNotReadyError, OrderTooOldError, OffsetMissingError, OrderNotIndexedError,
} from '../src/orderIndex.ts';
import { daysToSync, markSynced, processableOrders } from '../src/bol/sync.ts';
import type { PlatformId } from '../src/orders.ts';

const TZ = 'Europe/Amsterdam';
const up = (db: Db, ...o: [string, string][]) => upP(db, 'bol', ...o);
const upP = (db: Db, platform: PlatformId, ...o: [string, string][]) =>
  upsertOrders(db, platform, o.map(([orderId, rankedAt]) => ({ orderId, rankedAt })), TZ);
const numberingState = (db: Db) => ns(db, 'bol');
const setOffset = (db: Db, year: number, n: number) => so(db, 'bol', year, n);
const orderSequence = (db: Db, orderId: string) => seq(db, 'bol', orderId);

test('addDays crosses month and year', () => {
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('first sync covers 90 days', () => {
  const db = openDb(':memory:');
  const d = daysToSync(db, '2026-11-30');
  assert.equal(d.length, 90);
  assert.equal(d[0], '2026-09-02');
  assert.equal(d[89], '2026-11-30');
  markSynced(db, '2026-11-30');
  assert.deepEqual(numberingState(db), { coverageStart: '2026-09-02', offsetYear: 2026, offset: null });
});

test('later sync resumes one day back', () => {
  const db = openDb(':memory:');
  markSynced(db, '2026-11-30');
  assert.deepEqual(daysToSync(db, '2026-12-02'), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
});

test('gap moves coverage start and clears its offset', () => {
  const db = openDb(':memory:');
  markSynced(db, '2026-01-10');
  assert.equal(numberingState(db).coverageStart, '2025-10-13');
  setOffset(db, 2026, 5);
  markSynced(db, '2026-06-01');
  assert.deepEqual(numberingState(db), { coverageStart: '2026-03-04', offsetYear: 2026, offset: null });
  markSynced(db, '2026-06-02');
  assert.equal(numberingState(db).coverageStart, '2026-03-04');
});

test('year boundary uses local day', () => {
  const db = openDb(':memory:');
  markSynced(db, '2027-03-31');
  up(db, ['A', '2026-12-31T23:30:00Z']);
  markSynced(db, '2027-03-31');
  assert.deepEqual(orderSequence(db, 'A'), { day: '2027-01-01', sequence: 1 });
});

test('placed_at normalised to UTC', () => {
  const db = openDb(':memory:');
  markSynced(db, '2027-03-31');
  up(db, ['C', '2027-02-01T10:00:00Z'], ['B', '2027-02-01T10:30:00+01:00']);
  assert.equal(orderSequence(db, 'B').sequence, 1);
  assert.equal(orderSequence(db, 'C').sequence, 2);
});

test('sequence = offset + rank', () => {
  const db = openDb(':memory:');
  markSynced(db, '2026-11-30');
  setOffset(db, 2026, 87);
  up(db, ['z', '2026-09-05T10:00:00Z'], ['b', '2026-10-01T10:00:00Z'], ['a', '2026-10-01T10:00:00Z']);
  assert.deepEqual(orderSequence(db, 'z'), { day: '2026-09-05', sequence: 88 });
  assert.deepEqual(orderSequence(db, 'a'), { day: '2026-10-01', sequence: 89 });
  assert.deepEqual(orderSequence(db, 'b'), { day: '2026-10-01', sequence: 90 });
});

test('refusals', () => {
  const db = openDb(':memory:');
  up(db, ['X', '2026-10-01T10:00:00Z']);
  assert.throws(() => orderSequence(db, 'X'), IndexNotReadyError);
  markSynced(db, '2026-11-30');
  up(db, ['old', '2026-08-31T12:00:00Z']);
  assert.throws(() => orderSequence(db, 'old'), OrderTooOldError);
  assert.throws(() => orderSequence(db, 'X'), (e: unknown) => e instanceof OffsetMissingError && e.year === 2026);
  assert.throws(() => orderSequence(db, 'nope'), OrderNotIndexedError);
  const db2 = openDb(':memory:');
  markSynced(db2, '2027-03-31');
  assert.deepEqual(numberingState(db2), { coverageStart: '2027-01-01', offsetYear: null, offset: null });
  up(db2, ['F', '2027-02-10T10:00:00Z']);
  assert.deepEqual(orderSequence(db2, 'F'), { day: '2027-02-10', sequence: 1 });
});

test('last sync exactly 90 days back: coverage restarts, that year offset cleared', () => {
  const db = openDb(':memory:');
  markSynced(db, '2026-08-01');
  setOffset(db, 2026, 5);
  const d = daysToSync(db, '2026-10-30');
  assert.equal(d.length, 90);
  assert.equal(d[0], '2026-08-02');
  markSynced(db, '2026-10-30');
  assert.deepEqual(numberingState(db), { coverageStart: '2026-08-02', offsetYear: 2026, offset: null });
});

test('last sync 88 days back: not a gap, resumes one day back', () => {
  const db = openDb(':memory:');
  markSynced(db, '2026-08-03');
  setOffset(db, 2026, 5);
  const d = daysToSync(db, '2026-10-30');
  assert.equal(d.length, 90);
  assert.equal(d[0], '2026-08-02');
  markSynced(db, '2026-10-30');
  assert.deepEqual(numberingState(db), { coverageStart: '2026-05-06', offsetYear: 2026, offset: 5 });
});

test('upsertOrders skips invalid dates and empty ids with a warning', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const db = openDb(':memory:');
  up(db, ['A', 'nonsense'], ['', '2026-01-01T10:00:00Z'], ['B', '2026-01-01T10:00:00Z']);
  assert.deepEqual(db.prepare('SELECT order_id FROM order_index').all().map((r) => r.order_id), ['B']);
  assert.equal(warn.mock.calls[0].arguments[0], 'order index: skipped order A with invalid date');
});

test('re-upsert updates placed_at and day', () => {
  const db = openDb(':memory:');
  markSynced(db, '2027-03-31');
  up(db, ['A', '2027-02-01T10:00:00Z'], ['B', '2027-02-02T10:00:00Z']);
  assert.equal(orderSequence(db, 'A').sequence, 1);
  up(db, ['A', '2027-02-03T10:00:00Z']);
  assert.equal(orderSequence(db, 'A').sequence, 2);
  assert.equal((db.prepare('SELECT day FROM order_index WHERE order_id = ?').get('A') as { day: string }).day, '2027-02-03');
});

test('processableOrders: only indexed orders within 90 days of the last sync; everything before the first sync', () => {
  const db = openDb(':memory:');
  assert.deepEqual([...processableOrders(db, ['A', 'B'])], ['A', 'B']);
  up(db, ['IN', '2026-09-02T10:00:00Z'], ['OLD', '2026-09-01T10:00:00Z']);
  markSynced(db, '2026-11-30');
  assert.deepEqual([...processableOrders(db, ['IN', 'OLD', 'MISSING'])], ['IN']);
});

test('platforms are counted separately', () => {
  const db = openDb(':memory:');
  markSynced(db, '2027-03-31');
  setCoverageStart(db, 'woo', '2027-01-01');
  up(db, ['B1', '2027-02-01T08:00:00Z'], ['B2', '2027-02-01T09:00:00Z']);
  upP(db, 'woo', ['W1', '2027-02-01T10:00:00Z'], ['B1', '2027-02-01T11:00:00Z']);
  assert.deepEqual(seq(db, 'woo', 'W1'), { day: '2027-02-01', sequence: 1 });
  assert.deepEqual(seq(db, 'woo', 'B1'), { day: '2027-02-01', sequence: 2 }); // same id on another platform is its own order
  assert.deepEqual(orderSequence(db, 'B2'), { day: '2027-02-01', sequence: 2 });
  assert.throws(() => seq(db, 'woo', 'B2'), OrderNotIndexedError);
});

test('setCoverageStart only sets once; meta is per platform', () => {
  const db = openDb(':memory:');
  setCoverageStart(db, 'woo', '2027-01-01');
  setCoverageStart(db, 'woo', '2027-02-01');
  assert.equal(getMeta(db, 'woo', 'coverage_start'), '2027-01-01');
  assert.equal(getMeta(db, 'bol', 'coverage_start'), null);
  assert.throws(() => orderSequence(db, 'X'), IndexNotReadyError);
});

test('per-day sequence restarts each day; sequenceAt counts an unindexed order', () => {
  const db = openDb(':memory:');
  markSynced(db, '2026-12-03');
  setOffset(db, 2026, 50);
  up(db, ['a', '2026-12-02T08:00:00Z'], ['b', '2026-12-02T09:00:00Z'], ['c', '2026-12-02T10:00:00Z'], ['d', '2026-12-03T08:00:00Z']);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((o) => seq(db, 'bol', o, true).sequence), [1, 2, 3, 1]); // offset ignored
  assert.deepEqual(seq(db, 'bol', 'd', true), { day: '2026-12-03', sequence: 1 });
  const at = { orderId: 'new', rankedAt: '2026-12-02T12:00:00.000Z', day: '2026-12-02' };
  assert.deepEqual(sequenceAt(db, 'bol', at, true), { day: '2026-12-02', sequence: 4 });
  assert.equal(sequenceAt(db, 'bol', at, false).sequence, 50 + 4);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((o) => seq(db, 'bol', o).sequence), [51, 52, 53, 54]);
});
