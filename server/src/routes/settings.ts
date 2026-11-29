import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import express, { Router } from 'express';
import type { Services } from '../app.ts';
import type { Config } from '../config.ts';
import { getSettings, saveSettings, transaction, type Db, type Settings } from '../db.ts';
import { renderPdf } from '../invoices.ts';
import { counterScope, formatInvoiceNumber, peekNextNumber, setNextValue, validateFormat, validateNext, wouldCollide } from '../numbering.ts';
import { BUNDLED_FONTS, fontFaceCss } from '../render/fonts.ts';
import { sampleSnapshot } from '../sampleSnapshot.ts';

const MAX_TEXT = 500;
const text = (v: unknown) => typeof v === 'string' && v.trim().length <= MAX_TEXT ? v.trim() : undefined;
const TEXT_KEYS = ['companyName', 'street', 'postalCode', 'city', 'kvk', 'btw', 'iban', 'email',
  'headerText', 'paymentLine', 'thankYouText', 'closingText', 'signatureName', 'footerText'] as const;
type Patch = { patch: Partial<Settings>; nextNumber?: number };

// The only client-writable keys (logoFile/customFontFile are set by the upload routes); each returns the clean value or undefined = invalid.
const WRITABLE: Record<string, (v: unknown, cur: Settings) => unknown> = {
  ...Object.fromEntries(TEXT_KEYS.map((k) => [k, text])),
  extraLines: (v) => Array.isArray(v) && v.length <= 6 && v.every((x) => text(x) !== undefined) ? v.map((x) => text(x)).filter(Boolean) : undefined,
  accentColor: (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : undefined,
  font: (v, cur) => BUNDLED_FONTS.some((f) => f.id === v) || (v === 'custom' && cur.customFontFile) ? v : undefined,
  numberFormat: (v) => typeof v === 'string' && !validateFormat(v) ? v : undefined,
};

function parsePatch(body: unknown, cur: Settings): Patch | { error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { error: 'Ongeldig verzoek' };
  const b = body as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const [k, check] of Object.entries(WRITABLE)) {
    if (b[k] === undefined) continue;
    const v = check(b[k], cur);
    if (v === undefined) return { error: k === 'numberFormat' ? (validateFormat(String(b[k])) ?? 'Ongeldig nummerformaat') : `Ongeldige waarde voor ${k}` };
    patch[k] = v;
  }
  if (b.nextNumber !== undefined) { const err = validateNext(b.nextNumber); if (err) return { error: err }; }
  return { patch: patch as Partial<Settings>, nextNumber: b.nextNumber as number | undefined };
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isSvg = (b: Buffer) => /^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(b.subarray(0, 2048).toString('utf8'));
const LOGO_TYPES: Record<string, (b: Buffer) => boolean> = {
  'image/png': (b) => b.subarray(0, 8).equals(PNG_MAGIC),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/svg+xml': isSvg,
};
const FONT_MAGIC = new Map([['wOF2', 'woff2'], ['OTTO', 'otf'], ['\0\x01\0\0', 'ttf']]);
const FONTS = BUNDLED_FONTS.map(({ id, label }) => ({ id, label }));

export function settingsRouter({ config, db, renderer, assets }: { config: Config; db: Db } & Pick<Services, 'renderer' | 'assets'>): Router {
  const r = Router();
  const view = () => {
    const settings = getSettings(db);
    return { settings, fonts: FONTS, next: peekNextNumber(db, settings.numberFormat, new Date(), config.tz) };
  };
  const bad = (res: express.Response, error: string) => { res.status(400).json({ error }); };
  const raw = (limit: number) => express.raw({ type: () => true, limit });
  const bodyOf = (req: express.Request) => Buffer.isBuffer(req.body) && req.body.length ? req.body : null;

  // Saves the new file name, then deletes the old file by basename only (a tampered setting cannot escape dataDir).
  async function swapFile(key: 'logoFile' | 'customFontFile', name: string | null, extra: Partial<Settings> = {}) {
    const old = getSettings(db)[key];
    saveSettings(db, { [key]: name, ...extra });
    if (old) await unlink(join(config.dataDir, basename(old))).catch(() => {});
    assets.invalidate();
  }

  r.get('/settings', (_req, res) => { res.json(view()); });

  r.put('/settings', (req, res) => {
    const cur = getSettings(db);
    const p = parsePatch(req.body, cur);
    if ('error' in p) return bad(res, p.error);
    const now = new Date();
    const format = p.patch.numberFormat ?? cur.numberFormat;
    if (p.patch.numberFormat !== undefined || p.nextNumber !== undefined) {
      const value = p.nextNumber ?? peekNextNumber(db, format, now, config.tz).value;
      if (wouldCollide(db, format, value, now, config.tz)) { res.status(409).json({ error: 'Dit nummer is al gebruikt' }); return; }
    }
    transaction(db, () => {
      saveSettings(db, p.patch);
      if (p.nextNumber !== undefined) setNextValue(db, counterScope(format, now, config.tz), p.nextNumber);
    });
    assets.invalidate();
    res.json(view());
  });

  r.get('/settings/number-example', (req, res) => {
    const format = String(req.query.format ?? '');
    const now = new Date();
    const next = req.query.next === undefined ? undefined : Number(req.query.next);
    const error = validateFormat(format) ?? (next === undefined ? null : validateNext(next));
    res.json(error ? { error } : { formatted: formatInvoiceNumber(format, next ?? peekNextNumber(db, format, now, config.tz).value, now, config.tz) });
  });

  r.post('/settings/logo', raw(1024 * 1024), async (req, res) => {
    const buf = bodyOf(req);
    const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase() ?? '';
    if (!buf || !Object.hasOwn(LOGO_TYPES, type) || !LOGO_TYPES[type](buf)) return bad(res, 'Alleen PNG-, JPEG- of SVG-afbeeldingen tot 1 MB');
    const png = await renderer.rasterize(buf, type, 600).catch(() => null);
    if (!png) return bad(res, 'Afbeelding kon niet worden gelezen');
    const name = `logo-${randomUUID()}.png`;
    await writeFile(join(config.dataDir, name), png);
    await swapFile('logoFile', name);
    res.json({ ok: true });
  });

  r.delete('/settings/logo', async (_req, res) => {
    await swapFile('logoFile', null);
    res.json({ ok: true });
  });

  r.post('/settings/font', raw(2 * 1024 * 1024), async (req, res) => {
    const buf = bodyOf(req);
    const ext = buf && FONT_MAGIC.get(buf.subarray(0, 4).toString('latin1'));
    if (!buf || !ext) return bad(res, 'Alleen TTF-, OTF- of WOFF2-lettertypen tot 2 MB');
    const name = `font-${randomUUID()}.${ext}`;
    await writeFile(join(config.dataDir, name), buf);
    await swapFile('customFontFile', name, { font: 'custom' });
    res.json({ ok: true });
  });

  r.post('/settings/sample-preview', async (req, res) => {
    const cur = getSettings(db);
    const p = parsePatch(req.body, cur);
    if ('error' in p) return bad(res, p.error);
    const settings = { ...cur, ...p.patch };
    const now = new Date();
    const invoiceNumber = formatInvoiceNumber(settings.numberFormat, p.nextNumber ?? peekNextNumber(db, settings.numberFormat, now, config.tz).value, now, config.tz);
    const snapshot = sampleSnapshot();
    const pdf = await renderPdf({ config, renderer, assets }, settings, snapshot, invoiceNumber, snapshot.shippingCost, now, true, { fontCss: fontFaceCss(settings, config.dataDir) });
    res.type('application/pdf').set('Cache-Control', 'no-store').send(pdf);
  });
  return r;
}
