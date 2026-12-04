import type { Db } from '../db.ts';
import type { ThumbnailCache } from '../images.ts';
import { OrderSync } from '../orderSync.ts';
import type { Platform } from '../platforms.ts';
import { normalizeOrderId, ORDER_ID_RE, type BolApi } from './api.ts';
import { bolIndexRun } from './sync.ts';

export const BOL_LABELS = { order: 'Bestelnummer bol', code: 'EAN' };

export function createBolPlatform({ db, api, thumbs, tz }: {
  db: Db; api: Pick<BolApi, 'getOrder' | 'listOrdersChangedOn'>; thumbs: Pick<ThumbnailCache, 'getMany'>; tz: string;
}): Platform & { index: OrderSync } {
  return {
    id: 'bol',
    labels: BOL_LABELS,
    parseOrderId: (input) => { const id = normalizeOrderId(input); return ORDER_ID_RE.test(id) ? id : null; },
    getOrder: (orderId) => api.getOrder(orderId),
    async thumbnails(order) {
      const byCode = await thumbs.getMany(order.items.map((i) => i.code));
      return Object.fromEntries(order.items.flatMap((i) => byCode[i.code] ? [[i.orderItemId, byCode[i.code]!]] : []));
    },
    index: new OrderSync(bolIndexRun({ db, api, tz })),
    uploads: true,
  };
}
