import { test } from 'node:test';
import assert from 'node:assert/strict';
import { direction, invoicePath, metaFor, orderPath, previewPath } from '../src/nav.ts';

const m = (p: string) => metaFor(p)!.meta;
test('metaFor matches the table and decodes params', () => {
  assert.equal(m('/').hero, true);
  assert.equal(metaFor('/bestelling/bol/A2K8290LP8/voorbeeld')!.params.orderId, 'A2K8290LP8');
  const w = metaFor('/bestelling/woo/1234/voorbeeld')!;
  assert.equal(w.meta.path, '/bestelling/:platform/:orderId/voorbeeld');
  assert.equal(w.params.platform, 'woo');
  assert.equal(m('/factuur/2026-0001').tab, 'historie');
  assert.equal(metaFor('/nope'), null);
});
test('back link targets are fixed parents', () => {
  const v = metaFor('/bestelling/woo/A1/voorbeeld')!;
  assert.equal(v.meta.parent!.to(v.params), '/bestelling/woo/A1');
  const s = metaFor('/bestelling/bol/A%2F1/voorbeeld')!;
  assert.equal(s.meta.parent!.to(s.params), '/bestelling/bol/A%2F1');
  assert.equal(m('/factuur/X').parent!.to({}), '/historie');
  assert.equal(m('/').parent, undefined);
});
test('path builders encode their parts', () => {
  assert.equal(orderPath('bol', 'A/1 b'), '/bestelling/bol/A%2F1%20b');
  assert.equal(orderPath('woo', '1234'), '/bestelling/woo/1234');
  assert.equal(previewPath('bol', 'A/1 b', 's/1 x'), '/bestelling/bol/A%2F1%20b/voorbeeld?s=s%2F1%20x');
  assert.equal(invoicePath('2026/0001 a'), '/factuur/2026%2F0001%20a');
});
test('direction', () => {
  assert.equal(direction(m('/'), m('/bestelling/bol/A1')), 'push');
  assert.equal(direction(m('/bestelling/bol/A1'), m('/bestelling/bol/A1/voorbeeld')), 'push');
  assert.equal(direction(m('/bestelling/bol/A1/voorbeeld'), m('/factuur/X')), 'push');
  assert.equal(direction(m('/bestelling/bol/A1'), m('/factuur/X')), 'push');
  assert.equal(direction(m('/historie'), m('/factuur/X')), 'push');
  assert.equal(direction(m('/factuur/X'), m('/historie')), 'back');
  assert.equal(direction(m('/bestelling/bol/A1/voorbeeld'), m('/bestelling/bol/A1')), 'back');
  assert.equal(direction(m('/'), m('/historie')), 'fade');
  assert.equal(direction(m('/factuur/X'), m('/')), 'fade');      // tab switch from deep page
  assert.equal(direction(undefined, m('/')), 'fade');
});

test('woo order numbers lose one leading # in the path', () => {
  assert.equal(orderPath('woo', '#1001'), '/bestelling/woo/1001');
  assert.equal(orderPath('woo', '##1001'), '/bestelling/woo/%23%231001');
  assert.equal(orderPath('bol', '#1001'), '/bestelling/bol/%231001');
});
