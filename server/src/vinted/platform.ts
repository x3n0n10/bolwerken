import type { Db } from '../db.ts';
import { setCoverageStart } from '../orderIndex.ts';
import type { OrderData } from '../orders.ts';
import type { Platform } from '../platforms.ts';

export const VINTED_ORDER_ID_RE = /^\d{1,20}$/;

export class VintedNotFoundError extends Error {}

// Orders are typed in by hand (no API): numbered at confirm, so there is no index to sync.
export function createVintedPlatform({ db }: { db: Db }): Platform {
  setCoverageStart(db, 'vinted', '2000-01-01'); // sequenceAt throws without a coverage start
  return {
    id: 'vinted',
    labels: { order: 'Bestelnummer Vinted', code: '' },
    parseOrderId: (input) => VINTED_ORDER_ID_RE.test(input.trim()) ? input.trim() : null,
    async getOrder(orderId) {
      const row = db.prepare('SELECT data FROM vinted_orders WHERE order_id = ?').get(orderId) as { data: string } | undefined;
      if (!row) throw new VintedNotFoundError();
      return JSON.parse(row.data) as OrderData;
    },
    thumbnails: async () => ({}),
    index: { sync: async () => {} },
    uploads: false,
    numberOnConfirm: true,
  };
}
