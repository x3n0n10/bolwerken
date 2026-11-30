import type { Db } from './db.ts';
import { transaction } from './db.ts';
import { localDate } from './format.ts';

export class IndexNotReadyError extends Error {
  constructor() { super('Order index has no coverage yet'); }
}
export class OrderTooOldError extends Error {
  constructor() { super('Order is older than the indexed period'); }
}
export class OffsetMissingError extends Error {
  year: number;
  constructor(year: number) { super(`Orders before coverage start in ${year} not set`); this.year = year; }
}
export class OrderNotIndexedError extends Error {
  constructor() { super('Order is not indexed'); }
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const getMeta = (db: Db, key: string): string | null =>
  (db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
const setMeta = (db: Db, key: string, value: string): void => {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
};

export function upsertOrders(db: Db, orders: { orderId: string; placedAt: string }[], tz: string): void {
  const st = db.prepare(
    'INSERT INTO order_index (order_id, placed_at, day) VALUES (?, ?, ?) ON CONFLICT(order_id) DO UPDATE SET placed_at = excluded.placed_at, day = excluded.day');
  transaction(db, () => {
    for (const o of orders) {
      const at = new Date(o.placedAt);
      if (!o.orderId || Number.isNaN(at.getTime())) { console.warn(`order index: skipped order ${o.orderId} with invalid date`); continue; }
      st.run(o.orderId, at.toISOString(), localDate(o.placedAt, tz));
    }
  });
}

// First day of the 90-day window bol serves orders for.
const windowStart = (day: string): string => addDays(day, -89);

// Resuming one day before `last` must still fit in the 90-day window, else coverage restarts.
const isGap = (last: string, today: string): boolean => addDays(last, -1) < windowStart(today);

const max = (a: string, b: string): string => (a > b ? a : b);

export function daysToSync(db: Db, today: string): string[] {
  const last = getMeta(db, 'last_synced_day');
  const floor = windowStart(today); // never exceed the 90-day window
  const start = last !== null && !isGap(last, today) ? addDays(last, -1) : floor;
  const days: string[] = [];
  for (let d = start; d <= today; d = addDays(d, 1)) days.push(d);
  return days;
}

// Orders bol still serves: placed within the 90-day window of the last sync. Before the first sync nothing can be ruled out.
export function processableOrders(db: Db, orderIds: string[]): Set<string> {
  const last = getMeta(db, 'last_synced_day');
  if (last === null) return new Set(orderIds);
  const rows = db.prepare(`SELECT order_id FROM order_index WHERE day >= ? AND order_id IN (${orderIds.map(() => '?').join(',')})`)
    .all(windowStart(last), ...orderIds) as { order_id: string }[];
  return new Set(rows.map((r) => r.order_id));
}

export function markSynced(db: Db, today: string): void {
  transaction(db, () => {
    const last = getMeta(db, 'last_synced_day');
    const start = windowStart(today);
    if (getMeta(db, 'coverage_start') === null) setMeta(db, 'coverage_start', start);
    else if (last !== null && isGap(last, today)) {
      setMeta(db, 'coverage_start', start);
      db.prepare('DELETE FROM year_offsets WHERE year = ?').run(Number(start.slice(0, 4)));
    }
    setMeta(db, 'last_synced_day', today);
  });
}

export function numberingState(db: Db): { coverageStart: string | null; offsetYear: number | null; offset: number | null } {
  const coverageStart = getMeta(db, 'coverage_start');
  if (coverageStart === null || coverageStart.endsWith('-01-01')) return { coverageStart, offsetYear: null, offset: null };
  const offsetYear = Number(coverageStart.slice(0, 4));
  const row = db.prepare('SELECT orders_before FROM year_offsets WHERE year = ?').get(offsetYear) as { orders_before: number } | undefined;
  return { coverageStart, offsetYear, offset: row?.orders_before ?? null };
}

export function setOffset(db: Db, year: number, ordersBefore: number): void {
  db.prepare('INSERT INTO year_offsets (year, orders_before) VALUES (?, ?) ON CONFLICT(year) DO UPDATE SET orders_before = excluded.orders_before')
    .run(year, ordersBefore);
}

export function orderSequence(db: Db, orderId: string): { year: number; sequence: number } {
  const st = numberingState(db);
  if (st.coverageStart === null) throw new IndexNotReadyError();
  const row = db.prepare('SELECT placed_at, day FROM order_index WHERE order_id = ?').get(orderId) as { placed_at: string; day: string } | undefined;
  if (!row) throw new OrderNotIndexedError();
  if (row.day < st.coverageStart) throw new OrderTooOldError();
  const year = Number(row.day.slice(0, 4));
  let offset = 0;
  if (year === st.offsetYear) {
    if (st.offset === null) throw new OffsetMissingError(year);
    offset = st.offset;
  }
  const { n } = db.prepare(
    `SELECT COUNT(*) AS n FROM order_index WHERE day >= ? AND day <= ?
     AND (placed_at < ? OR (placed_at = ? AND order_id <= ?))`,
  ).get(max(st.coverageStart, `${year}-01-01`), `${year}-12-31`, row.placed_at, row.placed_at, orderId) as { n: number };
  return { year, sequence: offset + n };
}
