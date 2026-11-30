import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, extname, join } from 'node:path';
import type { Settings } from '../db.ts';

const require = createRequire(import.meta.url);

const faces = (mime: string, files: Buffer[], weights: number[]) => files.map((f, i) =>
  `@font-face{font-family:'InvoiceFont';font-weight:${weights[i]};font-style:normal;src:url(data:${mime};base64,${f.toString('base64')})}`).join('\n');

const cache = new Map<string, string>();
function bundledCss(id: string): string {
  let css = cache.get(id);
  if (!css) {
    const dir = join(require.resolve(`@fontsource/${id}/package.json`), '..', 'files');
    css = faces('font/woff2', [400, 700].map((w) => readFileSync(join(dir, `${id}-latin-${w}-normal.woff2`))), [400, 700]);
    cache.set(id, css);
  }
  return css;
}

export const BUNDLED_FONTS = ([['inter', 'Inter'], ['source-serif-4', 'Source Serif 4'],
  ['ibm-plex-sans', 'IBM Plex Sans'], ['lora', 'Lora']] as const).map(([id, label]) => ({
  id, label, get css() { return bundledCss(id); },
}));

const MIME: Record<string, string> = { '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff2': 'font/woff2' };

export function fontFaceCss(s: Settings, dataDir: string): string {
  const mime = s.font === 'custom' && s.customFontFile ? MIME[extname(s.customFontFile).toLowerCase()] : undefined;
  if (mime) {
    try {
      const f = readFileSync(join(dataDir, basename(s.customFontFile!)));
      return faces(mime, [f, f], [400, 700]);
    } catch { /* missing file: fall back */ }
  }
  return bundledCss(BUNDLED_FONTS.some((f) => f.id === s.font) ? s.font : 'inter');
}
