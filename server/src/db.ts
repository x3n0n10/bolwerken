import { chmodSync, closeSync, mkdirSync, openSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateFormat } from './numbering.ts';
import { PLATFORM_IDS, type PlatformId } from './orders.ts';

export type Db = DatabaseSync;

export type Settings = {
  companyName: string; street: string; postalCode: string; city: string;
  kvk: string; btw: string; iban: string; email: string;
  extraLines: string[]; logoFile: string | null;
  font: string; customFontFile: string | null; accentColor: string;
  headerText: string; thankYouText: string; closingText: string;
  signatureName: string; footerText: string;
  platforms: Record<PlatformId, { numberFormat: string; paymentLine: string }>;
};

export const TEXT_KEYS = ['companyName', 'street', 'postalCode', 'city', 'kvk', 'btw', 'iban', 'email',
  'headerText', 'thankYouText', 'closingText', 'signatureName', 'footerText'] as const;
export type UploadStatus = 'none' | 'processing' | 'success' | 'failed';
export type InvoiceRow = {
  id: number; platform: PlatformId; invoice_number: string; order_number: string;
  customer_name: string; total_incl_vat: number; issued_at: string;
};
export type UploadRow = {
  invoice_id: number; shipment_id: string; status: UploadStatus;
  process_id: string | null; updated_at: string;
};

export const DEFAULTS: Settings = {
  companyName: '', street: '', postalCode: '', city: '', kvk: '', btw: '', iban: '', email: '',
  extraLines: [], logoFile: null, font: 'inter', customFontFile: null, accentColor: '#1f4e79',
  headerText: '', thankYouText: 'Hartelijk dank voor uw aankoop.',
  closingText: 'Met vriendelijke groet,', signatureName: '', footerText: '',
  platforms: {
    bol: { numberFormat: 'B{YYYY}-{NUMBER:4}', paymentLine: 'Betaald via bol.com' },
    woo: { numberFormat: 'W{YYYY}-{NUMBER:4}', paymentLine: 'Betaald via {METHOD}' },
    vinted: { numberFormat: 'V{YYYY}-{MM}{DD}{NUMBER:3}', paymentLine: 'Betaald via Vinted' },
  },
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  platform TEXT NOT NULL,
  invoice_number TEXT UNIQUE NOT NULL,
  order_number TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  total_incl_vat INTEGER NOT NULL,
  issued_at TEXT NOT NULL,
  UNIQUE(platform, order_number)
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
CREATE TABLE IF NOT EXISTS order_index (platform TEXT NOT NULL, order_id TEXT NOT NULL, ranked_at TEXT NOT NULL, day TEXT NOT NULL,
  PRIMARY KEY(platform, order_id));
CREATE INDEX IF NOT EXISTS order_index_rank ON order_index(platform, day, ranked_at);
CREATE TABLE IF NOT EXISTS year_offsets (platform TEXT NOT NULL, year INTEGER NOT NULL, orders_before INTEGER NOT NULL,
  PRIMARY KEY(platform, year));
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS vinted_orders (order_id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL);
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
  const cols = db.prepare("SELECT name FROM pragma_table_info('invoices')").all() as { name: string }[];
  if (cols.length && !cols.some((c) => c.name === 'platform')) addPlatforms(db, path);
  db.exec(SCHEMA);
  return db;
}

// Upgrade from before platforms: everything so far is bol's. Backup first, then all-or-nothing.
function addPlatforms(db: Db, path: string): void {
  if (path !== ':memory:') {
    let backup = `${path}.pre-platforms`;
    let fd: number;
    try { fd = openSync(backup, 'wx', 0o600); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      backup = `${backup}-${Date.now()}`; // never overwrite an earlier backup
      fd = openSync(backup, 'wx', 0o600);
    }
    closeSync(fd);
    try { db.prepare('VACUUM INTO ?').run(backup); } catch (e) { // VACUUM INTO accepts an existing empty file
      try { unlinkSync(backup); } catch {} // no partial backup left behind; the VACUUM error is the one to report
      throw e;
    }
    console.log(`database: upgrading for platforms, backup at ${backup}`);
  }
  // Rebuilt tables are swapped in by renaming; foreign keys off and legacy renames keep bol_uploads pointing at "invoices".
  db.exec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;');
  try {
    transaction(db, () => {
      db.exec(`ALTER TABLE invoices RENAME TO invoices_v1;
        ALTER TABLE order_index RENAME TO order_index_v1;
        ALTER TABLE year_offsets RENAME TO year_offsets_v1;`);
      db.exec(SCHEMA);
      db.exec(`INSERT INTO invoices (id, platform, invoice_number, order_number, customer_name, total_incl_vat, issued_at)
          SELECT id, 'bol', invoice_number, order_number, customer_name, total_incl_vat, issued_at FROM invoices_v1;
        INSERT INTO order_index (platform, order_id, ranked_at, day) SELECT 'bol', order_id, placed_at, day FROM order_index_v1;
        INSERT INTO year_offsets (platform, year, orders_before) SELECT 'bol', year, orders_before FROM year_offsets_v1;
        UPDATE meta SET key = 'bol:' || key;
        DROP TABLE invoices_v1; DROP TABLE order_index_v1; DROP TABLE year_offsets_v1;`);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('database upgrade: foreign key check failed, nothing changed');
    });
  } finally {
    db.exec('PRAGMA legacy_alter_table = OFF; PRAGMA foreign_keys = ON;');
  }
}

export function getSettings(db: Db): Settings {
  const s: Record<string, unknown> = { ...DEFAULTS };
  const old: Record<string, unknown> = {}; // numberFormat/paymentLine, stored before platforms
  for (const r of db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]) {
    if (Object.hasOwn(DEFAULTS, r.key)) s[r.key] = JSON.parse(r.value);
    else if (r.key === 'numberFormat' || r.key === 'paymentLine') old[r.key] = JSON.parse(r.value);
  }
  const platforms = {} as Settings['platforms'];
  for (const id of PLATFORM_IDS) {
    const legacy = id === 'bol' && s.platforms === DEFAULTS.platforms ? old : {};
    const p: Settings['platforms'][PlatformId] = { ...DEFAULTS.platforms[id], ...(s.platforms as Partial<Settings['platforms']>)[id], ...legacy } as Settings['platforms'][PlatformId];
    for (const k of ['numberFormat', 'paymentLine'] as const) if (typeof p[k] !== 'string') p[k] = DEFAULTS.platforms[id][k];
    if (validateFormat(p.numberFormat)) p.numberFormat = DEFAULTS.platforms[id].numberFormat; // stored before a year became mandatory
    platforms[id] = p;
  }
  s.platforms = platforms;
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

export const findInvoiceByOrder = (db: Db, platform: PlatformId, orderNumber: string) =>
  db.prepare('SELECT * FROM invoices WHERE platform = ? AND order_number = ?').get(platform, orderNumber) as InvoiceRow | undefined;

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
