import type { Db } from '../db.ts';
import { localDate } from '../format.ts';
import type { ThumbnailCache } from '../images.ts';
import { getMeta, setCoverageStart, setMeta, upsertOrders } from '../orderIndex.ts';
import { OrderSync } from '../orderSync.ts';
import type { Platform } from '../platforms.ts';
import { normalizeWooOrderId, type WooApi } from './api.ts';

type Api = Pick<WooApi, 'getOrder' | 'listPaidOrdersModifiedAfter'>;
const OVERLAP_MS = 3_600_000; // re-read the last hour: orders saved while the previous run was listing
const DAY_MS = 86_400_000;
const INDEX_RULE = '2'; // bump when the paid rule changes: one full rescan (rows are only added or updated, never removed)

// One run of Woo's order index sync: paid orders modified since the previous run (or since January last year on the first run).
const wooIndexRun = ({ db, api, tz }: { db: Db; api: Pick<Api, 'listPaidOrdersModifiedAfter'>; tz: string }) => async (now: Date): Promise<void> => {
  const watermark = getMeta(db, 'woo', 'modified_watermark');
  let after: number;
  if (watermark === null || getMeta(db, 'woo', 'index_rule') !== INDEX_RULE) {
    setCoverageStart(db, 'woo', `${Number(localDate(now.toISOString(), tz).slice(0, 4)) - 1}-01-01`);
    const start = getMeta(db, 'woo', 'coverage_start')!; // a failed earlier first run may have stored an older year
    after = Date.parse(`${start}T00:00:00Z`) - DAY_MS; // a day early covers every time zone; numbering ignores orders before coverage
  } else after = Date.parse(watermark) - OVERLAP_MS;
  const orders = await api.listPaidOrdersModifiedAfter(new Date(after).toISOString());
  upsertOrders(db, 'woo', orders, tz);
  setMeta(db, 'woo', 'modified_watermark', now.toISOString());
  setMeta(db, 'woo', 'index_rule', INDEX_RULE);
};

export function createWooPlatform({ db, api, thumbs, tz, now }: {
  db: Db; api: Api; thumbs: Pick<ThumbnailCache, 'get'>; tz: string; now?: () => Date; // now: injected by tests
}): Platform & { index: OrderSync } {
  const run = wooIndexRun({ db, api, tz });
  return {
    id: 'woo',
    labels: { order: 'Bestelnummer webshop', code: 'Artikelcode' },
    parseOrderId: normalizeWooOrderId,
    getOrder: (orderId) => api.getOrder(orderId),
    async thumbnails(order) {
      const out: Record<string, string> = {};
      await Promise.all(order.items.map(async ({ orderItemId, image }) => {
        const uri = image && await thumbs.get(image.key, image.url);
        if (uri) out[orderItemId] = uri;
      }));
      return out;
    },
    index: new OrderSync(now ? () => run(now()) : run),
    uploads: false,
  };
}
