import type { BolApi } from './bol/api.ts';
import type { Db } from './db.ts';
import { localDate } from './format.ts';
import { daysToSync, markSynced, upsertOrders } from './orderIndex.ts';

const HOUR = 3_600_000;

export class OrderSync {
  #o: { db: Db; api: Pick<BolApi, 'listOrdersChangedOn'>; tz: string };
  #running: Promise<void> | null = null;
  #timer: NodeJS.Timeout | null = null;
  constructor(o: { db: Db; api: Pick<BolApi, 'listOrdersChangedOn'>; tz: string }) { this.#o = o; }

  sync(now = new Date()): Promise<void> {
    this.#running ??= this.#run(now).finally(() => { this.#running = null; });
    return this.#running;
  }

  async #run(now: Date): Promise<void> {
    const { db, api, tz } = this.#o;
    const today = localDate(now.toISOString(), tz);
    for (const day of daysToSync(db, today)) upsertOrders(db, await api.listOrdersChangedOn(day), tz);
    markSynced(db, today);
  }

  start(): void {
    this.stop();
    const run = () => this.sync().catch((e) => console.error(`order sync: ${e instanceof Error ? e.message : e}`));
    void run();
    this.#timer = setInterval(run, HOUR).unref();
  }

  stop(): void { if (this.#timer) clearInterval(this.#timer); this.#timer = null; }
}
