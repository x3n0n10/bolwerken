import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { numberingState as ns } from '../src/orderIndex.ts';
import { OrderSync } from '../src/orderSync.ts';
import { bolIndexRun } from '../src/bol/sync.ts';

const numberingState = (db: ReturnType<typeof openDb>) => ns(db, 'bol');
const now = new Date('2026-11-30T12:00:00Z');
function setup(failOn?: string) {
  let fail = failOn;
  const db = openDb(':memory:');
  const days: string[] = [];
  const api = { listOrdersChangedOn: async (d: string) => {
    days.push(d);
    if (d === fail) throw new Error('boom');
    return [{ orderId: `O${d}`, placedAt: `${d}T10:00:00Z` }];
  } };
  return { db, days, stopFailing: () => { fail = undefined; }, sync: new OrderSync(bolIndexRun({ db, api, tz: 'Europe/Amsterdam' })) };
}

test('first sync queries 90 days then marks synced', async () => {
  const { db, days, sync } = setup();
  await sync.sync(now);
  assert.equal(days.length, 90);
  assert.equal(numberingState(db).coverageStart, '2026-09-02');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM order_index').get() as { n: number }).n, 90);
});

test('failure does not mark synced', async () => {
  const { db, sync, stopFailing } = setup('2026-10-15');
  await assert.rejects(sync.sync(now), /boom/);
  assert.equal(numberingState(db).coverageStart, null);
  stopFailing();
  await sync.sync(now); // a failed run must not stick
  assert.equal(numberingState(db).coverageStart, '2026-09-02');
});

test('concurrent sync calls share one run', async () => {
  const { days, sync } = setup();
  await Promise.all([sync.sync(now), sync.sync(now)]);
  assert.equal(days.length, 90);
});
