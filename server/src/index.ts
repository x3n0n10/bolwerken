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
import { WooApi } from './woo/api.ts';
import { WooClient } from './woo/client.ts';
import { createVintedPlatform } from './vinted/platform.ts';
import { createWooPlatform } from './woo/platform.ts';

process.umask(0o077); // db, -wal and -shm files get 0600
const config = loadConfig(process.env);
const db = openDb(`${config.dataDir}/bolwerken.db`);
const log = config.platformDebug ? console.log : undefined; // request logging for both platform clients
const api = config.bol ? new BolApi(new BolClient({ ...config.bol, demo: config.bolDemo, readOnly: config.readOnly, log }), config.tz) : undefined;
const renderer = await Renderer.launch(config);
const thumbs = new ThumbnailCache({ dir: `${config.dataDir}/thumbs`, api, renderer });
const platforms: Platforms = {};
const indexes: OrderSync[] = [];
if (api) {
  const bol = createBolPlatform({ db, api, thumbs, tz: config.tz });
  platforms.bol = bol;
  indexes.push(bol.index);
  resumePolling({ config, db, api, platforms });
}
if (config.woo) {
  const woo = createWooPlatform({ db, api: new WooApi(new WooClient({ ...config.woo, log }), config.tz), thumbs, tz: config.tz });
  platforms.woo = woo;
  indexes.push(woo.index);
}
if (config.vinted) platforms.vinted = createVintedPlatform({ db });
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
