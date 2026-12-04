import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';

const base = { BOL_CLIENT_ID: 'id', BOL_CLIENT_SECRET: 's' };

test('loadConfig defaults', () => {
  const c = loadConfig(base);
  assert.deepEqual([c.readOnly, c.bolDemo, c.bolDebug, c.tz, c.dataDir, c.invoicesDir, c.port],
    [false, false, false, 'Europe/Amsterdam', '/data', '/invoices', 3000]);
});
test('invalid TZ throws, message names TZ', () => {
  assert.throws(() => loadConfig({ ...base, TZ: 'Mars/Olympus' }), /TZ/);
  assert.equal(loadConfig({ ...base, TZ: 'UTC' }).tz, 'UTC');
});
test('READ_ONLY accepts true/1/yes', () => {
  for (const v of ['true', '1', 'yes']) assert.equal(loadConfig({ ...base, READ_ONLY: v }).readOnly, true);
});
test('no platform configured is refused', () => {
  assert.throws(() => loadConfig({}), { message: 'Configure at least one platform (BOL_CLIENT_ID/BOL_CLIENT_SECRET or WOO_URL/WOO_CONSUMER_KEY/WOO_CONSUMER_SECRET)' });
});
test('half a bol credential is refused', () => {
  for (const env of [{ BOL_CLIENT_ID: 'id' }, { BOL_CLIENT_SECRET: 's' }])
    assert.throws(() => loadConfig(env), { message: 'Set both BOL_CLIENT_ID and BOL_CLIENT_SECRET' });
  assert.deepEqual(loadConfig(base).bol, { clientId: 'id', clientSecret: 's' });
});
test('overrides', () => {
  const c = loadConfig({ ...base, BOL_DEMO: 'true', TZ: 'UTC', DATA_DIR: '/d', INVOICES_DIR: '/i', PORT: '8080', CHROMIUM_PATH: '/c' });
  assert.deepEqual([c.bolDemo, c.tz, c.dataDir, c.invoicesDir, c.port, c.chromiumPath],
    [true, 'UTC', '/d', '/i', 8080, '/c']);
});
test('invalid or empty PORT throws', () => {
  for (const v of ['', 'abc', '70000']) assert.throws(() => loadConfig({ ...base, PORT: v }), /PORT/);
});
test('boolean flags: false values ok, typo throws', () => {
  for (const v of ['false', '0', 'no', '']) assert.equal(loadConfig({ ...base, READ_ONLY: v }).readOnly, false);
  assert.throws(() => loadConfig({ ...base, READ_ONLY: 'ture' }), /READ_ONLY/);
  assert.throws(() => loadConfig({ ...base, BOL_DEMO: 'maybe' }), /BOL_DEMO/);
  assert.equal(loadConfig(base).chromiumNoSandbox, false);
  assert.equal(loadConfig({ ...base, CHROMIUM_NO_SANDBOX: '1' }).chromiumNoSandbox, true);
  assert.throws(() => loadConfig({ ...base, CHROMIUM_NO_SANDBOX: 'ture' }), /CHROMIUM_NO_SANDBOX/);
});
