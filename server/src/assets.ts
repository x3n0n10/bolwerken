import { readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { getSettings, type Db } from './db.ts';
import { fontFaceCss } from './render/fonts.ts';

const LOGO_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };

// Font CSS and logo data URI, built once; call invalidate() after settings or uploads change.
export class AssetCache {
  private cached: { fontCss: string; logoDataUri: string | null } | null = null;
  private db: Db;
  private dataDir: string;
  constructor(db: Db, dataDir: string) { this.db = db; this.dataDir = dataDir; }

  get(): { fontCss: string; logoDataUri: string | null } {
    if (!this.cached) {
      const s = getSettings(this.db);
      let logoDataUri: string | null = null;
      const mime = s.logoFile ? LOGO_MIME[extname(s.logoFile).toLowerCase()] : undefined;
      if (s.logoFile && mime) {
        try { logoDataUri = `data:${mime};base64,${readFileSync(join(this.dataDir, basename(s.logoFile))).toString('base64')}`; } catch { /* missing file: no logo */ }
      }
      this.cached = { fontCss: fontFaceCss(s, this.dataDir), logoDataUri };
    }
    return this.cached;
  }

  invalidate(): void { this.cached = null; }
}
