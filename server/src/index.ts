import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig(process.env);
// Placeholder until Task 2 provides the real sqlite Db.
const db = { prepare: () => ({ get: () => ({}) }) };
createApp({ config, db }).listen(config.port, () => console.log(`listening on ${config.port}`));
