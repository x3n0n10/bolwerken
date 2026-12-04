import type { Db } from './db.ts';
import { transaction } from './db.ts';
import { localDate } from './format.ts';
import type { PlatformId } from './orders.ts';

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

// Meta rows are stored as `<platform>:<key>`; only these two know that.
export const getMeta = (db: Db, platform: PlatformId, key: string): string | null =>
  (db.prepare('SELECT value FROM meta WHERE key = ?').get(`${platform}:${key}`) as { value: string } | undefined)?.value ?? null;
export const setMeta = (db: Db, platform: PlatformId, key: string, value: string): void => {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`${platform}:${key}`, value);
};

export function setCoverageStart(db: Db, platform: PlatformId, day: string): void {
  if (getMeta(db, platform, 'coverage_start') === null) setMeta(db, platform, 'coverage_start', day);
}

export function upsertOrders(db: Db, platform: PlatformId, orders: { orderId: string; rankedAt: string }[], tz: string): void {
  const st = db.prepare(`INSERT INTO order_index (platform, order_id, ranked_at, day) VALUES (?, ?, ?, ?)
    ON CONFLICT(platform, order_id) DO UPDATE SET ranked_at = excluded.ranked_at, day = excluded.day`);
  transaction(db, () => {
    for (const o of orders) {
      const at = new Date(o.rankedAt);
      if (!o.orderId || Number.isNaN(at.getTime())) { console.warn(`order index: skipped order ${o.orderId} with invalid date`); continue; }
      st.run(platform, o.orderId, at.toISOString(), localDate(o.rankedAt, tz));
    }
  });
}

const max = (a: string, b: string): string => (a > b ? a : b);

export function numberingState(db: Db, platform: PlatformId): { coverageStart: string | null; offsetYear: number | null; offset: number | null } {
  const coverageStart = getMeta(db, platform, 'coverage_start');
  if (coverageStart === null || coverageStart.endsWith('-01-01')) return { coverageStart, offsetYear: null, offset: null };
  const offsetYear = Number(coverageStart.slice(0, 4));
  const row = db.prepare('SELECT orders_before FROM year_offsets WHERE platform = ? AND year = ?').get(platform, offsetYear) as { orders_before: number } | undefined;
  return { coverageStart, offsetYear, offset: row?.orders_before ?? null };
}

export function setOffset(db: Db, platform: PlatformId, year: number, ordersBefore: number): void {
  db.prepare('INSERT INTO year_offsets (platform, year, orders_before) VALUES (?, ?, ?) ON CONFLICT(platform, year) DO UPDATE SET orders_before = excluded.orders_before')
    .run(platform, year, ordersBefore);
}

export function orderSequence(db: Db, platform: PlatformId, orderId: string): { year: number; sequence: number } {
  const st = numberingState(db, platform);
  if (st.coverageStart === null) throw new IndexNotReadyError();
  const row = db.prepare('SELECT ranked_at, day FROM order_index WHERE platform = ? AND order_id = ?').get(platform, orderId) as { ranked_at: string; day: string } | undefined;
  if (!row) throw new OrderNotIndexedError();
  if (row.day < st.coverageStart) throw new OrderTooOldError();
  const year = Number(row.day.slice(0, 4));
  let offset = 0;
  if (year === st.offsetYear) {
    if (st.offset === null) throw new OffsetMissingError(year);
    offset = st.offset;
  }
  const { n } = db.prepare(
    `SELECT COUNT(*) AS n FROM order_index WHERE platform = ? AND day >= ? AND day <= ?
     AND (ranked_at < ? OR (ranked_at = ? AND order_id <= ?))`,
  ).get(platform, max(st.coverageStart, `${year}-01-01`), `${year}-12-31`, row.ranked_at, row.ranked_at, orderId) as { n: number };
  return { year, sequence: offset + n };
}
