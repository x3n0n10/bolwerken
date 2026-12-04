import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import express, { Router } from 'express';
import type { Services } from '../app.ts';
import type { Config } from '../config.ts';
import { getSettings, saveSettings, TEXT_KEYS, transaction, type Db, type Settings } from '../db.ts';
import { localDate } from '../format.ts';
import { renderPdf } from '../invoices.ts';
import { PLATFORM_IDS, type PlatformId } from '../orders.ts';
import { numberingState, setOffset } from '../orderIndex.ts';
import { fileStem, formatInvoiceNumber, validateFormat } from '../numbering.ts';
import { BUNDLED_FONTS, fontFaceCss } from '../render/fonts.ts';
import { sampleSnapshot } from '../sampleSnapshot.ts';

const MAX_TEXT = 500;
const text = (v: unknown) => typeof v === 'string' && v.trim().length <= MAX_TEXT ? v.trim() : undefined;

// The only client-writable keys (logoFile/customFontFile are set by the upload routes); each returns the clean value or undefined = invalid.
const WRITABLE: Record<string, (v: unknown, cur: Settings) => unknown> = {
  ...Object.fromEntries(TEXT_KEYS.map((k) => [k, text])),
  extraLines: (v) => Array.isArray(v) && v.length <= 6 && v.every((x) => text(x) !== undefined) ? v.map((x) => text(x)).filter(Boolean) : undefined,
  accentColor: (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : undefined,
  font: (v, cur) => BUNDLED_FONTS.some((f) => f.id === v) || (v === 'custom' && cur.customFontFile) ? v : undefined,
  platforms: (v, cur) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
    const out = structuredClone(cur.platforms);
    for (const [key, p] of Object.entries(v)) {
      const id = key as PlatformId;
      if (!PLATFORM_IDS.includes(id) || typeof p !== 'object' || p === null) return undefined;
      const { numberFormat, paymentLine } = p as Record<string, unknown>;
      if (numberFormat !== undefined) {
        if (typeof numberFormat !== 'string') return undefined;
        const error = validateFormat(numberFormat);
        if (error) throw new Error(error); // the specific message reaches the client
        out[id].numberFormat = numberFormat;
      }
      if (paymentLine !== undefined) { const t = text(paymentLine); if (t === undefined) return undefined; out[id].paymentLine = t; }
    }
    return out;
  },
};

function parsePatch(body: unknown, cur: Settings, enabled: PlatformId[]): { patch: Partial<Settings> } | { error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { error: 'Ongeldig verzoek' };
  const b = body as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const [k, check] of Object.entries(WRITABLE)) {
    if (b[k] === undefined) continue;
    let v: unknown;
    try { v = check(b[k], cur); } catch (e) { return { error: (e as Error).message }; }
    if (v === undefined) return { error: `Ongeldige waarde voor ${k}` };
    patch[k] = v;
  }
  // only enabled platforms number invoices, and only an edit of the formats is checked: a saved clash must not block other settings
  const platforms = patch.platforms as Settings['platforms'] | undefined;
  // compared as file stems: '{YYYY}/{NUMBER:4}' and '{YYYY}-{NUMBER:4}' would share PDF names
  const formats = platforms ? enabled.map((id) => fileStem(platforms[id].numberFormat)) : [];
  if (new Set(formats).size < formats.length) return { error: 'Elk platform heeft een eigen nummerformaat nodig' };
  return { patch: patch as Partial<Settings> };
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

export function settingsRouter({ config, db, renderer, assets, platforms }: { config: Config; db: Db } & Pick<Services, 'renderer' | 'assets' | 'platforms'>): Router {
  const r = Router();
  const enabled = PLATFORM_IDS.filter((id) => platforms[id]);
  const view = () => ({ settings: getSettings(db), fonts: FONTS, numbering: Object.fromEntries(PLATFORM_IDS.map((id) => [id, numberingState(db, id)])) as Record<PlatformId, ReturnType<typeof numberingState>> });
  // what the 100th order of this year would be numbered
  const example = (format: string) => formatInvoiceNumber(format, 100, Number(localDate(new Date().toISOString(), config.tz).slice(0, 4)));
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
    const p = parsePatch(req.body, cur, enabled);
    if ('error' in p) return bad(res, p.error);
    const ob = (req.body as Record<string, unknown>).ordersBefore;
    const platform = (req.body as Record<string, unknown>).platform as PlatformId;
    if (ob !== undefined && !PLATFORM_IDS.includes(platform)) return bad(res, 'Ongeldig platform');
    const { offsetYear } = ob === undefined ? { offsetYear: null } : numberingState(db, platform);
    if (ob !== undefined) {
      if (offsetYear === null) return bad(res, 'Er hoeft nu geen aantal ingevuld te worden');
      if ((req.body as Record<string, unknown>).offsetYear !== offsetYear) return void res.status(409).json({ error: 'Het aantal bestellingen hoort bij een ander jaar; laad de pagina opnieuw' });
      if (typeof ob !== 'number' || !Number.isSafeInteger(ob) || ob < 0) return bad(res, 'Het aantal bestellingen moet een geheel getal vanaf 0 zijn.');
    }
    transaction(db, () => {
      saveSettings(db, p.patch);
      if (ob !== undefined && offsetYear !== null) setOffset(db, platform, offsetYear, ob as number);
    });
    assets.invalidate();
    res.json(view());
  });

  r.get('/settings/number-example', (req, res) => {
    const format = String(req.query.format ?? '');
    const error = validateFormat(format);
    if (error) return bad(res, error);
    res.json({ formatted: example(format) });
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
    const p = parsePatch(req.body, cur, enabled);
    if ('error' in p) return bad(res, p.error);
    const settings = { ...cur, ...p.patch };
    const id = enabled[0]; // the first enabled platform stands for all in the preview
    const pdf = await renderPdf({ config, renderer, assets }, settings, sampleSnapshot(id), platforms[id]!.labels, example(settings.platforms[id].numberFormat), new Date(), true, { fontCss: fontFaceCss(settings, config.dataDir) });
    res.type('application/pdf').set('Cache-Control', 'no-store').send(pdf);
  });
  return r;
}
