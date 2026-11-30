import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateFormat } from './numbering.ts';

export type Db = DatabaseSync;

export type Settings = {
  companyName: string; street: string; postalCode: string; city: string;
  kvk: string; btw: string; iban: string; email: string;
  extraLines: string[]; logoFile: string | null;
  font: string; customFontFile: string | null; accentColor: string;
  headerText: string; paymentLine: string; thankYouText: string; closingText: string;
  signatureName: string; footerText: string; numberFormat: string;
};

export const TEXT_KEYS = ['companyName', 'street', 'postalCode', 'city', 'kvk', 'btw', 'iban', 'email',
  'headerText', 'paymentLine', 'thankYouText', 'closingText', 'signatureName', 'footerText'] as const;
export type UploadStatus = 'none' | 'processing' | 'success' | 'failed';
export type InvoiceRow = {
  id: number; invoice_number: string; order_number: string;
  customer_name: string; total_incl_vat: number; issued_at: string;
};
export type UploadRow = {
  invoice_id: number; shipment_id: string; status: UploadStatus;
  process_id: string | null; updated_at: string;
};

export const DEFAULTS: Settings = {
  companyName: '', street: '', postalCode: '', city: '', kvk: '', btw: '', iban: '', email: '',
  extraLines: [], logoFile: null, font: 'inter', customFontFile: null, accentColor: '#1f4e79',
  headerText: '', paymentLine: 'Betaald via bol.com', thankYouText: 'Hartelijk dank voor uw aankoop.',
  closingText: 'Met vriendelijke groet,', signatureName: '', footerText: '',
  numberFormat: '{YYYY}-{NUMBER:4}',
};

const SCHEMA = `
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

export function openDb(path: string): Db {
  const onDisk = path !== ':memory:';
  if (onDisk) {
    mkdirSync(dirname(path), { recursive: true });
    closeSync(openSync(path, 'a', 0o600)); // create with 0600
  }
  const db = new DatabaseSync(path);
  if (onDisk) chmodSync(path, 0o600); // pre-existing files
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  db.exec(SCHEMA);
  return db;
}

export function getSettings(db: Db): Settings {
  const s: Record<string, unknown> = { ...DEFAULTS };
  for (const r of db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]) {
    if (Object.hasOwn(DEFAULTS, r.key)) s[r.key] = JSON.parse(r.value);
  }
  if (validateFormat(s.numberFormat as string)) s.numberFormat = DEFAULTS.numberFormat; // stored before a year became mandatory
  return s as Settings;
}

export function saveSettings(db: Db, patch: Partial<Settings>): Settings {
  const ins = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  transaction(db, () => {
    for (const [k, v] of Object.entries(patch)) {
      if (Object.hasOwn(DEFAULTS, k) && v !== undefined) ins.run(k, JSON.stringify(v));
    }
  });
  return getSettings(db);
}

export const findInvoiceByOrder = (db: Db, orderNumber: string) =>
  db.prepare('SELECT * FROM invoices WHERE order_number = ?').get(orderNumber) as InvoiceRow | undefined;

export const findInvoiceByNumber = (db: Db, n: string) =>
  db.prepare('SELECT * FROM invoices WHERE invoice_number = ?').get(n) as InvoiceRow | undefined;

export function listUploads(db: Db, invoiceId: number): UploadRow[] {
  return db.prepare('SELECT * FROM bol_uploads WHERE invoice_id = ? ORDER BY shipment_id').all(invoiceId) as UploadRow[];
}

export const listProcessingInvoiceIds = (db: Db): number[] =>
  (db.prepare("SELECT DISTINCT invoice_id FROM bol_uploads WHERE status = 'processing' AND process_id IS NOT NULL").all() as { invoice_id: number }[]).map((r) => r.invoice_id);

export function upsertUpload(db: Db, row: UploadRow): void {
  db.prepare(`INSERT INTO bol_uploads (invoice_id, shipment_id, status, process_id, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(shipment_id) DO UPDATE SET invoice_id = excluded.invoice_id, status = excluded.status,
    process_id = excluded.process_id, updated_at = excluded.updated_at`)
    .run(row.invoice_id, row.shipment_id, row.status, row.process_id, row.updated_at);
}

export function aggregate(uploads: UploadRow[]): UploadStatus | 'partial' {
  const st = uploads.map((u) => u.status);
  if (st.every((s) => s === 'none')) return 'none'; // also true for no rows
  if (st.includes('processing')) return 'processing';
  if (st.every((s) => s === 'success')) return 'success';
  if (st.includes('failed')) return 'failed';
  return 'partial';
}

export function listInvoices(db: Db): (InvoiceRow & { uploadStatus: UploadStatus | 'partial' })[] {
  const uploads = db.prepare('SELECT * FROM bol_uploads').all() as UploadRow[];
  const byInvoice = Map.groupBy(uploads, (u) => u.invoice_id);
  return (db.prepare('SELECT * FROM invoices ORDER BY id DESC').all() as InvoiceRow[])
    .map((i) => ({ ...i, uploadStatus: aggregate(byInvoice.get(i.id) ?? []) }));
}

export function transaction<T>(db: Db, fn: () => T): T {
  if (db.isTransaction) return fn(); // nested: the outer transaction commits
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
