import { createApp } from './app.ts';
import { AssetCache } from './assets.ts';
import { BolApi } from './bol/api.ts';
import { BolClient } from './bol/client.ts';
import { createBolPlatform } from './bol/platform.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { ThumbnailCache } from './images.ts';
import type { OrderSync } from './orderSync.ts';
import type { Platforms } from './platforms.ts';
import { Renderer } from './render/browser.ts';
import { SnapshotStore } from './snapshots.ts';
import { resumePolling } from './uploads.ts';

process.umask(0o077); // db, -wal and -shm files get 0600
const config = loadConfig(process.env);
const db = openDb(`${config.dataDir}/bolwerken.db`);
// bol's API is only called for bol orders and invoices, which need platforms.bol; without credentials it stays unused
const api = new BolApi(new BolClient({ clientId: config.bol?.clientId ?? '', clientSecret: config.bol?.clientSecret ?? '', demo: config.bolDemo, readOnly: config.readOnly, log: config.bolDebug ? console.log : undefined }), config.tz);
const renderer = await Renderer.launch(config);
const thumbs = new ThumbnailCache({ dir: `${config.dataDir}/thumbs`, api, renderer });
const platforms: Platforms = {};
const indexes: OrderSync[] = [];
if (config.bol) {
  const bol = createBolPlatform({ db, api, thumbs, tz: config.tz });
  platforms.bol = bol;
  indexes.push(bol.index);
  resumePolling({ config, db, api, platforms });
}
for (const i of indexes) i.start();
const server = createApp({ config, db, api, renderer, snapshots: new SnapshotStore(), assets: new AssetCache(db, config.dataDir), platforms })
  .listen(config.port, () => console.log(`listening on ${config.port}`));

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, () => {
    for (const i of indexes) i.stop();
    server.close();
    server.closeAllConnections();
    renderer.close().finally(() => process.exit(0));
  });
}
