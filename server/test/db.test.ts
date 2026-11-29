import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, type UploadStatus, getSettings, saveSettings, listInvoices, findInvoiceByOrder, findInvoiceByNumber, listUploads, upsertUpload, transaction, type Db } from '../src/db.ts';

const addInvoice = (db: Db, n: number, order = `ORD${n}`) =>
  Number(db.prepare('INSERT INTO invoices (invoice_number, order_number, customer_name, total_incl_vat, issued_at) VALUES (?,?,?,?,?)')
    .run(`2026-000${n}`, order, 'Jan Voorbeeld', 1210, `2026-01-0${n}`).lastInsertRowid);
const up = (db: Db, invoiceId: number, shipmentId: string, status: UploadStatus) =>
  upsertUpload(db, { invoice_id: invoiceId, shipment_id: shipmentId, status, process_id: null, updated_at: 'now' });

test('settings: defaults, merged patch, extraLines array', () => {
  const db = openDb(':memory:');
  const d = getSettings(db);
  assert.equal(d.paymentLine, 'Betaald via bol.com');
  assert.equal(d.numberFormat, '{YYYY}-{NUMBER:4}');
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
  assert.equal(findInvoiceByOrder(db, 'ORD2')?.invoice_number, '2026-0002');
  assert.equal(findInvoiceByNumber(db, '2026-0001')?.order_number, 'ORD1');
  assert.equal(findInvoiceByOrder(db, 'nope'), undefined);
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
