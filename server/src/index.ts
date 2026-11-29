import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';

process.umask(0o077); // db, -wal and -shm files get 0600
const config = loadConfig(process.env);
const db = openDb(`${config.dataDir}/bolwerken.db`);
createApp({ config, db }).listen(config.port, () => console.log(`listening on ${config.port}`));
