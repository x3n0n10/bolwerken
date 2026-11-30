import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNavDirection, navDirection } from '../src/transitions.ts';

test('navDirection', () => {
  assert.equal(navDirection('/', '/bestelling/A1', 'PUSH'), 'push');
  assert.equal(navDirection('/bestelling/A1', '/', 'POP'), 'back');
  assert.equal(navDirection('/x', '/', 'PUSH'), 'fade'); // unknown route
});

test('installNavDirection sets data-nav only for view transitions', () => {
  let call: (state: object, opts: object) => void = () => {};
  const root = { dataset: {} as DOMStringMap };
  installNavDirection({ subscribe: (fn) => { call = fn as unknown as typeof call; return () => {}; } }, root);
  call({ historyAction: 'PUSH' }, { viewTransitionOpts: { currentLocation: { pathname: '/historie' }, nextLocation: { pathname: '/factuur/X' } } });
  assert.equal(root.dataset.nav, 'push');
  call({ historyAction: 'POP' }, {});
  assert.equal(root.dataset.nav, 'push');
});
