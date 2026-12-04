import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, type UploadStatus, getSettings, saveSettings, listInvoices, findInvoiceByOrder, findInvoiceByNumber, listUploads, upsertUpload, transaction, type Db } from '../src/db.ts';
import { getMeta, orderSequence } from '../src/orderIndex.ts';
import type { PlatformId } from '../src/orders.ts';

const addInvoice = (db: Db, n: number, order = `ORD${n}`, platform: PlatformId = 'bol') =>
  Number(db.prepare('INSERT INTO invoices (platform, invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES (?,?,?,?,?,?)')
    .run(platform, `2026-000${n}`, order, 'Jan Voorbeeld', 1210, `2026-01-0${n}`).lastInsertRowid);
const up = (db: Db, invoiceId: number, shipmentId: string, status: UploadStatus) =>
  upsertUpload(db, { invoice_id: invoiceId, shipment_id: shipmentId, status, process_id: null, updated_at: 'now' });

test('legacy number format and payment line become bol settings', () => {
  const db = openDb(':memory:');
  const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  put.run('numberFormat', JSON.stringify('F{YYYY}-{NUMBER:5}')); put.run('paymentLine', JSON.stringify('x'));
  const p = getSettings(db).platforms;
  assert.deepEqual(p.bol, { numberFormat: 'F{YYYY}-{NUMBER:5}', paymentLine: 'x' });
  assert.deepEqual(p.woo, { numberFormat: 'W{YYYY}-{NUMBER:4}', paymentLine: 'Betaald via {METHOD}' });
});

test('settings: defaults, merged patch, extraLines array', () => {
  const db = openDb(':memory:');
  const d = getSettings(db);
  assert.deepEqual(d.platforms.bol, { numberFormat: '{YYYY}-{NUMBER:4}', paymentLine: 'Betaald via bol.com' });
  assert.deepEqual(d.platforms.woo, { numberFormat: 'W{YYYY}-{NUMBER:4}', paymentLine: 'Betaald via {METHOD}' });
  assert.equal(d.accentColor, '#1f4e79');
  assert.equal(d.font, 'inter');
  assert.deepEqual([d.extraLines, d.logoFile, d.companyName], [[], null, '']);
  const s = saveSettings(db, { companyName: 'Voorbeeld BV', extraLines: ['a', 'b'] });
  assert.deepEqual(getSettings(db), s);
  assert.deepEqual(s.extraLines, ['a', 'b']);
  assert.equal(saveSettings(db, { city: 'Utrecht' }).companyName, 'Voorbeeld BV');
});

test('duplicate order_number / invoice_number throws', () => {
  const db = openDb(':memory:');
  addInvoice(db, 1, 'X');
  assert.throws(() => addInvoice(db, 2, 'X'));
  assert.throws(() => addInvoice(db, 1, 'Y')); // same invoice_number, new order
});

test('find + list newest first', () => {
  const db = openDb(':memory:');
  addInvoice(db, 1); addInvoice(db, 2);
  assert.equal(findInvoiceByOrder(db, 'bol', 'ORD2')?.invoice_number, '2026-0002');
  assert.equal(findInvoiceByNumber(db, '2026-0001')?.order_number, 'ORD1');
  assert.equal(findInvoiceByOrder(db, 'bol', 'nope'), undefined);
  assert.deepEqual(listInvoices(db).map((i) => i.invoice_number), ['2026-0002', '2026-0001']);
});

test('uploadStatus aggregate', () => {
  const db = openDb(':memory:');
  const cases: [UploadStatus[], string][] = [
    [[], 'none'], [['none', 'none'], 'none'], [['success', 'processing'], 'processing'],
    [['failed', 'processing'], 'processing'], [['success', 'success'], 'success'],
    [['success', 'failed'], 'failed'], [['failed', 'none'], 'failed'], [['success', 'none'], 'partial'],
  ];
  const ids = cases.map(([sts], i) => {
    const id = addInvoice(db, i + 1);
    sts.forEach((s, j) => up(db, id, `S${i}-${j}`, s));
    return id;
  });
  const by = new Map(listInvoices(db).map((i) => [i.id, i.uploadStatus]));
  cases.forEach(([sts, want], i) => assert.equal(by.get(ids[i]), want, sts.join()));
});

test('upsertUpload updates by shipment_id; listUploads', () => {
  const db = openDb(':memory:');
  const id = addInvoice(db, 1);
  up(db, id, 'S1', 'processing');
  upsertUpload(db, { invoice_id: id, shipment_id: 'S1', status: 'success', process_id: 'p1', updated_at: 't' });
  const rows = listUploads(db, id);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].status, rows[0].process_id], ['success', 'p1']);
});

test('transaction commits and rolls back on throw', () => {
  const db = openDb(':memory:');
  assert.equal(transaction(db, () => addInvoice(db, 1)), 1);
  assert.throws(() => transaction(db, () => { addInvoice(db, 2); throw new Error('boom'); }), /boom/);
  assert.equal(listInvoices(db).length, 1);
});

test('foreign keys enforced', () => {
  const db = openDb(':memory:');
  assert.throws(() => up(db, 99, 'S', 'none'));
});

test('settings: prototype keys in a patch are ignored', () => {
  const db = openDb(':memory:');
  const patch = JSON.parse('{"__proto__": "x", "toString": "y", "city": "Utrecht"}');
  assert.equal(saveSettings(db, patch).city, 'Utrecht');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM settings').get()!.c, 1);
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('toString', '"y"');
  assert.equal(typeof getSettings(db).toString, 'function');
});

test('same order number on two platforms', () => {
  const db = openDb(':memory:');
  addInvoice(db, 1, '1000001', 'bol');
  addInvoice(db, 2, '1000001', 'woo');
  assert.equal(findInvoiceByOrder(db, 'bol', '1000001')?.invoice_number, '2026-0001');
  assert.equal(findInvoiceByOrder(db, 'woo', '1000001')?.invoice_number, '2026-0002');
  assert.equal(findInvoiceByOrder(db, 'woo', '1000001')?.platform, 'woo');
});

// Today's SCHEMA before platforms existed, verbatim.
const V1_SCHEMA = `
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  invoice_number TEXT UNIQUE NOT NULL,
  order_number TEXT UNIQUE NOT NULL,
  customer_name TEXT NOT NULL,
  total_incl_vat INTEGER NOT NULL,
  issued_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bol_uploads (
  invoice_id INTEGER REFERENCES invoices,
  shipment_id TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL,
  process_id TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bol_uploads_invoice ON bol_uploads(invoice_id);
DROP TABLE IF EXISTS counters;
CREATE TABLE IF NOT EXISTS order_index (order_id TEXT PRIMARY KEY, placed_at TEXT NOT NULL, day TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS order_index_day ON order_index(day);
CREATE TABLE IF NOT EXISTS year_offsets (year INTEGER PRIMARY KEY, orders_before INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

// A file database as today's version leaves it; `extra` runs last, with foreign keys off.
function v1Db(extra = ''): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'db-v1-'));
  const path = join(dir, 'bolwerken.db');
  const old = new DatabaseSync(path);
  old.exec(V1_SCHEMA);
  old.exec(`INSERT INTO invoices (id, invoice_number, order_number, customer_name, total_incl_vat, issued_at)
      VALUES (7, '2026-0001', '1000001', 'Jan Jansen', 1210, '2026-10-02T10:00:00Z');
    INSERT INTO bol_uploads VALUES (7, 'S1', 'success', 'P1', '2026-10-02T11:00:00Z');
    INSERT INTO order_index VALUES ('1000001', '2026-10-01T10:00:00.000Z', '2026-10-01'), ('1000002', '2026-10-01T11:00:00.000Z', '2026-10-01');
    INSERT INTO year_offsets VALUES (2026, 99);
    INSERT INTO meta VALUES ('last_synced_day', '2026-11-30'), ('coverage_start', '2026-09-02');
    PRAGMA foreign_keys = OFF; ${extra}`);
  old.close();
  return { dir, path };
}

test('upgrades a database from before platforms', () => {
  const { dir, path } = v1Db();
  const db = openDb(path);
  const inv = findInvoiceByOrder(db, 'bol', '1000001');
  assert.deepEqual([inv?.id, inv?.platform, inv?.invoice_number], [7, 'bol', '2026-0001']);
  assert.deepEqual(listInvoices(db).map((i) => i.uploadStatus), ['success']);
  assert.deepEqual(orderSequence(db, 'bol', '1000001'), { day: '2026-10-01', sequence: 100 });
  assert.deepEqual(orderSequence(db, 'bol', '1000002'), { day: '2026-10-01', sequence: 101 });
  assert.equal(getMeta(db, 'bol', 'coverage_start'), '2026-09-02');
  assert.equal(getMeta(db, 'bol', 'last_synced_day'), '2026-11-30');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.throws(() => upsertUpload(db, { invoice_id: 99, shipment_id: 'S9', status: 'none', process_id: null, updated_at: 'now' })); // FKs back on
  const backup = new DatabaseSync(join(dir, 'bolwerken.db.pre-platforms'), { readOnly: true });
  assert.equal((backup.prepare('SELECT invoice_number FROM invoices').get() as { invoice_number: string }).invoice_number, '2026-0001');
  db.close();
  assert.deepEqual(readdirSync(dir).filter((f) => f.includes('pre-platforms')), ['bolwerken.db.pre-platforms']);
  openDb(path).close(); // already upgraded: no second backup
  assert.deepEqual(readdirSync(dir).filter((f) => f.includes('pre-platforms')), ['bolwerken.db.pre-platforms']);
});

test('upgrade never overwrites an existing backup', () => {
  const { dir, path } = v1Db();
  writeFileSync(`${path}.pre-platforms`, 'older backup');
  openDb(path).close();
  assert.equal(readFileSync(`${path}.pre-platforms`, 'utf8'), 'older backup');
  assert.equal(readdirSync(dir).filter((f) => /^bolwerken\.db\.pre-platforms-\d+$/.test(f)).length, 1);
});

test('failed upgrade leaves the database exactly as it was', () => {
  // an upload pointing at no invoice fails the final foreign key check, after all tables were rebuilt
  const { path } = v1Db("INSERT INTO bol_uploads VALUES (99, 'S2', 'none', NULL, 'now');");
  const before = new DatabaseSync(path);
  const dump = (d: DatabaseSync) => d.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY name").all();
  const schema = dump(before);
  before.close();
  assert.throws(() => openDb(path), /foreign key/i);
  assert.ok(existsSync(`${path}.pre-platforms`));
  const after = new DatabaseSync(path);
  assert.deepEqual(dump(after), schema);
  assert.deepEqual(after.prepare('SELECT key FROM meta ORDER BY key').all().map((r) => r.key), ['coverage_start', 'last_synced_day']);
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM order_index').get()!.n, 2);
});
