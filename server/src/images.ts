import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BolApi } from './bol/api.ts';
import type { Renderer } from './render/browser.ts';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_INFLIGHT = 4;
const toUri = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`;

const MEM_CAP = 500;
const MISS_TTL_MS = 10 * 60_000;

export class ThumbnailCache {
  private inflight = new Map<string, Promise<string | null>>();
  private mem = new Map<string, string>(); // insertion order = age; oldest dropped first
  private misses = new Map<string, number>(); // key -> expiry; keys with no image
  private active = 0;
  private waiting: (() => void)[] = [];
  private dirReady = false;
  private dir: string;
  private api?: Pick<BolApi, 'getPrimaryImageUrl'>; // resolves an EAN to an image url; unset without bol
  private renderer: Pick<Renderer, 'rasterize'>;
  private fetch: typeof fetch;

  constructor(o: { dir: string; api?: Pick<BolApi, 'getPrimaryImageUrl'>; renderer: Pick<Renderer, 'rasterize'>; fetch?: typeof fetch }) {
    this.dir = o.dir; this.api = o.api; this.renderer = o.renderer; this.fetch = o.fetch ?? fetch;
  }

  // key names the cached file; with url given the resolver is skipped
  get(key: string, url?: string): Promise<string | null> {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(key)) return Promise.resolve(null);
    const hit = this.mem.get(key);
    if (hit) return Promise.resolve(hit);
    if ((this.misses.get(key) ?? 0) > Date.now()) return Promise.resolve(null);
    let p = this.inflight.get(key);
    if (!p) {
      p = this.load(key, url).finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  async getMany(eans: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    await Promise.all([...new Set(eans)].map(async (e) => { const u = await this.get(e); if (u) out[e] = u; }));
    return out;
  }

  private remember(key: string, uri: string) {
    this.mem.set(key, uri);
    if (this.mem.size > MEM_CAP) this.mem.delete(this.mem.keys().next().value!);
    return uri;
  }

  // The finished slot is handed straight to the next waiter so a new caller can't slip in between.
  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= MAX_INFLIGHT) await new Promise<void>((r) => this.waiting.push(r));
    else this.active++;
    try { return await fn(); } finally {
      const next = this.waiting.shift();
      if (next) next(); else this.active--;
    }
  }

  private async load(key: string, given?: string): Promise<string | null> {
    const file = join(this.dir, `${key}.png`);
    try { return this.remember(key, toUri(await readFile(file))); } catch { /* miss */ }
    return this.limited(async () => {
      try {
        const url = given ?? await this.api?.getPrimaryImageUrl(key);
        if (!url || !/^https?:$/.test(new URL(url).protocol)) {
          this.misses.set(key, Date.now() + MISS_TTL_MS);
          return null;
        }
        const { body, mime } = await this.download(url);
        const png = await this.renderer.rasterize(body, mime, 160);
        if (!this.dirReady) { await mkdir(this.dir, { recursive: true }); this.dirReady = true; }
        await writeFile(`${file}.tmp`, png);
        await rename(`${file}.tmp`, file);
        return this.remember(key, toUri(png));
      } catch (e) {
        // message may embed a URL with a signed query string
        console.error(`thumbnail ${key} failed:`, String((e as Error).message).replace(/\?\S*/g, '?…'));
        return null;
      }
    });
  }

  private async download(url: string): Promise<{ body: Buffer; mime: string }> {
    const res = await this.fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const mime = res.headers.get('content-type') ?? '';
    if (!mime.startsWith('image/')) throw new Error('not an image');
    if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('too large');
    const chunks: Uint8Array[] = [];
    let n = 0;
    for await (const c of res.body ?? []) {
      n += c.length;
      if (n > MAX_BYTES) throw new Error('too large');
      chunks.push(c);
    }
    return { body: Buffer.concat(chunks), mime: mime.split(';')[0].trim() };
  }
}
