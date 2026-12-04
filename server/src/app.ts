import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { csrfGuard, securityHeaders } from './http/security.ts';
import { apiErrorHandler } from './http/errors.ts';
import type { AssetCache } from './assets.ts';
import { PLATFORM_IDS } from './orders.ts';
import type { Platforms } from './platforms.ts';
import { invoicesRouter } from './routes/invoices.ts';
import { ordersRouter } from './routes/orders.ts';
import { settingsRouter } from './routes/settings.ts';
import { vintedRouter } from './routes/vinted.ts';
import { uploadsRouter } from './routes/uploads.ts';
import type { UploadDeps } from './uploads.ts';
import type { Renderer } from './render/browser.ts';
import type { SnapshotStore } from './snapshots.ts';

export type Services = {
  api?: UploadDeps['api']; // bol's: open requests and uploads; only with bol configured
  renderer: Pick<Renderer, 'renderPdf' | 'rasterize'>; snapshots: SnapshotStore; assets: AssetCache; platforms: Platforms;
};
export type AppDeps = { config: Config; db: Db } & Services;

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function createApp({ config, db, api, renderer, snapshots, assets, platforms }: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true); // only reachable through the reverse proxy
  app.use(securityHeaders, csrfGuard);

  app.get('/healthz', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true });
    } catch (e) {
      console.error('healthz:', e instanceof Error ? e.message : e);
      res.status(500).json({ ok: false });
    }
  });

  app.get('/api/config', (_req, res) => {
    const enabled = PLATFORM_IDS.flatMap((id) => platforms[id] ? [{ id, uploads: platforms[id].uploads }] : []);
    res.json({ readOnly: config.readOnly, demo: config.bolDemo, tz: config.tz, platforms: enabled });
  });

  app.use('/api', express.json({ limit: '64kb' }), settingsRouter({ config, db, renderer, assets, platforms }), ordersRouter({ db, api, snapshots, platforms }), invoicesRouter({ config, db, renderer, assets, snapshots, platforms, api }));
  if (platforms.vinted) app.use('/api', vintedRouter({ db, tz: config.tz }));
  if (api) app.use('/api', uploadsRouter({ config, db, api, platforms }));
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Niet gevonden' }); });
  app.use('/api', apiErrorHandler);

  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('/{*splat}', (_req, res) => res.sendFile('index.html', { root: webDist }));
  }
  return app;
}
