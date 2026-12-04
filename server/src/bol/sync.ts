import type { Db } from '../db.ts';
import { transaction } from '../db.ts';
import { localDate } from '../format.ts';
import { addDays, getMeta, setCoverageStart, setMeta, upsertOrders } from '../orderIndex.ts';
import type { BolApi } from './api.ts';

// First day of the 90-day window bol serves orders for.
const windowStart = (day: string): string => addDays(day, -89);

// Resuming one day before `last` must still fit in the 90-day window, else coverage restarts.
const isGap = (last: string, today: string): boolean => addDays(last, -1) < windowStart(today);

export function daysToSync(db: Db, today: string): string[] {
  const last = getMeta(db, 'bol', 'last_synced_day');
  const floor = windowStart(today); // never exceed the 90-day window
  const start = last !== null && !isGap(last, today) ? addDays(last, -1) : floor;
  const days: string[] = [];
  for (let d = start; d <= today; d = addDays(d, 1)) days.push(d);
  return days;
}

// Orders bol still serves: placed within the 90-day window of the last sync. Before the first sync nothing can be ruled out.
export function processableOrders(db: Db, orderIds: string[]): Set<string> {
  const last = getMeta(db, 'bol', 'last_synced_day');
  if (last === null) return new Set(orderIds);
  const rows = db.prepare(`SELECT order_id FROM order_index WHERE platform = 'bol' AND day >= ? AND order_id IN (${orderIds.map(() => '?').join(',')})`)
    .all(windowStart(last), ...orderIds) as { order_id: string }[];
  return new Set(rows.map((r) => r.order_id));
}

export function markSynced(db: Db, today: string): void {
  transaction(db, () => {
    const last = getMeta(db, 'bol', 'last_synced_day');
    const start = windowStart(today);
    if (getMeta(db, 'bol', 'coverage_start') !== null && last !== null && isGap(last, today)) {
      setMeta(db, 'bol', 'coverage_start', start); // a gap restarts coverage
      db.prepare("DELETE FROM year_offsets WHERE platform = 'bol' AND year = ?").run(Number(start.slice(0, 4)));
    } else setCoverageStart(db, 'bol', start);
    setMeta(db, 'bol', 'last_synced_day', today);
  });
}

// One run of bol's order index sync: the days since the last run, then mark synced.
export const bolIndexRun = ({ db, api, tz }: { db: Db; api: Pick<BolApi, 'listOrdersChangedOn'>; tz: string }) => async (now: Date): Promise<void> => {
  const today = localDate(now.toISOString(), tz);
  for (const day of daysToSync(db, today)) {
    upsertOrders(db, 'bol', (await api.listOrdersChangedOn(day)).map((o) => ({ orderId: o.orderId, rankedAt: o.placedAt })), tz);
  }
  markSynced(db, today);
};
