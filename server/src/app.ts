import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import type { Config } from './config.ts';
import { csrfGuard, securityHeaders } from './http/security.ts';

// Minimal db shape; Task 2 replaces it with the real node:sqlite Db.
export type AppDeps = { config: Config; db: { prepare(sql: string): { get(): unknown } } };

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function createApp({ db }: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true); // only reachable through the reverse proxy
  app.use(securityHeaders, csrfGuard);

  app.get('/healthz', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false });
    }
  });

  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Niet gevonden' }); });

  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('/{*splat}', (_req, res) => res.sendFile('index.html', { root: webDist }));
  }
  return app;
}
