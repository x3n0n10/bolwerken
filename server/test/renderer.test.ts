import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Renderer } from '../src/render/browser.ts';
import { BUNDLED_FONTS, fontFaceCss } from '../src/render/fonts.ts';
import { loadConfig } from '../src/config.ts';
import type { Settings } from '../src/db.ts';

let r: Renderer;
before(async () => { r = await Renderer.launch(loadConfig({ BOL_CLIENT_ID: 'x', BOL_CLIENT_SECRET: 'x', ...process.env })); });
after(() => r.close());

async function pages(pdf: Buffer): Promise<string[]> {
  const task = getDocument({ data: new Uint8Array(pdf) });
  const doc = await task.promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(tc.items.map((it) => ('str' in it ? it.str : '')).join(' '));
  }
  await task.destroy();
  return out;
}

test('renderPdf returns a PDF', async () => {
  const pdf = await r.renderPdf('<p>Hallo</p>');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});

test('external resources are never fetched', async () => {
  let hits = 0;
  const srv = http.createServer((_q, s) => { hits++; s.end(); }).listen(0, '127.0.0.1');
  await new Promise((ok) => srv.once('listening', ok));
  const { port } = srv.address() as { port: number };
  try {
    await r.renderPdf(`<img src="http://127.0.0.1:${port}/x.png"><link rel=stylesheet href="http://127.0.0.1:${port}/a.css">`);
  } finally { srv.close(); }
  assert.equal(hits, 0);
});

test('scripts do not run', async () => {
  const [text] = await pages(await r.renderPdf('<p>Hallo</p><script>document.body.innerText="RAN"</script>'));
  assert.match(text, /Hallo/);
  assert.doesNotMatch(text, /RAN/);
});

test('40-row table spans pages, header repeated, footer "Pagina k van N"', async () => {
  const rows = Array.from({ length: 40 }, (_, i) => `<tr><td style="height:20mm">Rij ${i}</td></tr>`).join('');
  const ps = await pages(await r.renderPdf(`<table><thead><tr><th>KOPTEKST</th></tr></thead><tbody>${rows}</tbody></table>`));
  assert.ok(ps.length >= 2);
  ps.forEach((t, i) => {
    assert.match(t, /KOPTEKST/);
    assert.match(t, new RegExp(`Pagina ${i + 1} van ${ps.length}`));
  });
});

test('rasterize: 1000x500 SVG -> width 160', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="500"><rect width="1000" height="500" fill="red"/></svg>');
  const png = await r.rasterize(svg, 'image/svg+xml', 160);
  assert.equal(png.readUInt32BE(16), 160);
  assert.equal(png.readUInt32BE(20), 80);
});

test('rasterize: PNG input is accepted and not upscaled', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>');
  const png = await r.rasterize(await r.rasterize(svg, 'image/svg+xml', 40), 'image/png', 160);
  assert.equal(png.readUInt32BE(16), 40);
});

test('bundled fonts', () => {
  assert.deepEqual(BUNDLED_FONTS.map((f) => f.id), ['inter', 'source-serif-4', 'ibm-plex-sans', 'lora']);
  for (const f of BUNDLED_FONTS) assert.match(f.css, /font-family:\s*'?InvoiceFont'?[\s\S]*data:font\/woff2;base64,/);
});

const font = (id: string) => BUNDLED_FONTS.find((f) => f.id === id)!.css;

test('fontFaceCss: bundled, custom, fallback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'font-'));
  writeFileSync(join(dir, 'my.ttf'), 'FAKE');
  const s = (font: string, customFontFile: string | null) => ({ font, customFontFile }) as Settings;
  assert.equal(fontFaceCss(s('lora', null), dir), font('lora'));
  assert.match(fontFaceCss(s('custom', 'my.ttf'), dir), /font-weight:700;[^)]*data:font\/ttf;base64,RkFLRQ==/);
  assert.equal(fontFaceCss(s('custom', 'missing.ttf'), dir), font('inter'));
  assert.equal(fontFaceCss(s('custom', 'my.exe'), dir), font('inter'));
  assert.equal(fontFaceCss(s('nope', null), dir), font('inter'));
});

test('renderer relaunches after the browser crashes', async () => {
  await (r as any).browser.close();
  const pdf = await r.renderPdf('<p>Na crash</p>');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});
