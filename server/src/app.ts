import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { csrfGuard, securityHeaders } from './http/security.ts';
import { apiErrorHandler } from './http/errors.ts';
import type { AssetCache } from './assets.ts';
import type { BolApi } from './bol/api.ts';
import type { OrderSync } from './orderSync.ts';
import type { ThumbnailCache } from './images.ts';
import { invoicesRouter } from './routes/invoices.ts';
import { ordersRouter } from './routes/orders.ts';
import { settingsRouter } from './routes/settings.ts';
import { uploadsRouter } from './routes/uploads.ts';
import type { UploadDeps } from './uploads.ts';
import type { Renderer } from './render/browser.ts';
import type { SnapshotStore } from './snapshots.ts';

export type Services = {
  api: Pick<BolApi, 'getOrder' | 'listInvoiceRequests'> & UploadDeps['api']; renderer: Pick<Renderer, 'renderPdf' | 'rasterize'>;
  thumbs: Pick<ThumbnailCache, 'getMany'>; snapshots: SnapshotStore; assets: AssetCache;
  orderSync: Pick<OrderSync, 'sync'>;
};
export type AppDeps = { config: Config; db: Db } & Services;

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function createApp({ config, db, api, renderer, thumbs, snapshots, assets, orderSync }: AppDeps): Express {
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

  app.get('/api/config', (_req, res) => { res.json({ readOnly: config.readOnly, demo: config.bolDemo, tz: config.tz }); });

  app.use('/api', express.json({ limit: '64kb' }), settingsRouter({ config, db, renderer, assets }), ordersRouter({ db, api, thumbs, snapshots, orderSync }), invoicesRouter({ config, db, renderer, assets, snapshots, orderSync, api }), uploadsRouter({ config, db, api }));
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Niet gevonden' }); });
  app.use('/api', apiErrorHandler);

  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('/{*splat}', (_req, res) => res.sendFile('index.html', { root: webDist }));
  }
  return app;
}
