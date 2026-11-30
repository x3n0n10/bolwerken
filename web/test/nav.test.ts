import { test } from 'node:test';
import assert from 'node:assert/strict';
import { direction, metaFor } from '../src/nav.ts';

const m = (p: string) => metaFor(p)!.meta;
test('metaFor matches the table and decodes params', () => {
  assert.equal(m('/').hero, true);
  assert.equal(metaFor('/bestelling/A2K8290LP8/voorbeeld')!.params.orderId, 'A2K8290LP8');
  assert.equal(m('/factuur/2026-0001').tab, 'historie');
  assert.equal(metaFor('/nope'), null);
});
test('back link targets are fixed parents', () => {
  const v = metaFor('/bestelling/A1/voorbeeld')!;
  assert.equal(v.meta.parent!.to(v.params), '/bestelling/A1');
  assert.equal(m('/factuur/X').parent!.to({}), '/historie');
  assert.equal(m('/').parent, undefined);
});
test('direction', () => {
  assert.equal(direction(m('/'), m('/bestelling/A1'), false), 'push');
  assert.equal(direction(m('/bestelling/A1'), m('/bestelling/A1/voorbeeld'), false), 'push');
  assert.equal(direction(m('/bestelling/A1/voorbeeld'), m('/factuur/X'), false), 'push');
  assert.equal(direction(m('/bestelling/A1'), m('/factuur/X'), false), 'push');
  assert.equal(direction(m('/historie'), m('/factuur/X'), false), 'push');
  assert.equal(direction(m('/factuur/X'), m('/historie'), false), 'back');
  assert.equal(direction(m('/bestelling/A1/voorbeeld'), m('/bestelling/A1'), false), 'back');
  assert.equal(direction(m('/'), m('/historie'), false), 'fade');
  assert.equal(direction(m('/factuur/X'), m('/'), false), 'fade');      // tab switch from deep page
  assert.equal(direction(m('/bestelling/A1'), m('/'), true), 'back');   // browser/swipe back
  assert.equal(direction(m('/bestelling/A1'), m('/bestelling/A1'), true), 'back');
  assert.equal(direction(undefined, m('/'), false), 'fade');
});
