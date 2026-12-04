import { createApp } from './app.ts';
import { AssetCache } from './assets.ts';
import { BolApi } from './bol/api.ts';
import { bolIndexRun } from './bol/sync.ts';
import { BolClient } from './bol/client.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { ThumbnailCache } from './images.ts';
import { OrderSync } from './orderSync.ts';
import { Renderer } from './render/browser.ts';
import { SnapshotStore } from './snapshots.ts';
import { resumePolling } from './uploads.ts';

process.umask(0o077); // db, -wal and -shm files get 0600
const config = loadConfig(process.env);
const db = openDb(`${config.dataDir}/bolwerken.db`);
const api = new BolApi(new BolClient({ clientId: config.bolClientId, clientSecret: config.bolClientSecret, demo: config.bolDemo, readOnly: config.readOnly, log: config.bolDebug ? console.log : undefined }), config.tz);
const renderer = await Renderer.launch(config);
const thumbs = new ThumbnailCache({ dir: `${config.dataDir}/thumbs`, api, renderer });
resumePolling({ config, db, api });
const orderSync = new OrderSync(bolIndexRun({ db, api, tz: config.tz }));
orderSync.start();
const server = createApp({ config, db, api, renderer, thumbs, snapshots: new SnapshotStore(), assets: new AssetCache(db, config.dataDir), orderSync })
  .listen(config.port, () => console.log(`listening on ${config.port}`));

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, () => {
    orderSync.stop();
    server.close();
    server.closeAllConnections();
    renderer.close().finally(() => process.exit(0));
  });
}
