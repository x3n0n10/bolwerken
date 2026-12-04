import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SnapshotStore } from '../src/snapshots.ts';
import type { OrderData } from '../src/orders.ts';

const order: OrderData = { orderId: 'A1', platform: 'bol', charges: [], rankedAt: '2026-01-01', orderDate: '2026-01-01', items: [], shipmentIds: [],
  customer: { name: 'Jan', street: 'Straat 1', postalCode: '1000AA', city: 'Stad', countryCode: 'NL' } };

test('snapshot expires after TTL and ids are unique uuids', () => {
  let t = 1000;
  const s = new SnapshotStore(100, () => t);
  const a = s.put(order, { OI1: 'data:x' });
  const b = s.put(order, {});
  assert.match(a.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(a.id, b.id);
  assert.equal(s.get(a.id)?.thumbnails.OI1, 'data:x');
  t += 101;
  assert.equal(s.get(a.id), undefined);
  assert.equal(s.get(b.id), undefined);
  assert.equal(s.get('nope'), undefined);
});

test('put sweeps expired entries', () => {
  let t = 0;
  const s = new SnapshotStore(10, () => t);
  const a = s.put(order, {});
  t = 11;
  s.put(order, {});
  assert.equal(s.size, 1);
  assert.equal(s.get(a.id), undefined);
});
