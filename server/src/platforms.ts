import type { OrderData, PlatformId } from './orders.ts';
import type { OrderSync } from './orderSync.ts';

export interface Platform {
  id: PlatformId;
  labels: { order: string; code: string }; // shown on the invoice and in the web app
  parseOrderId(input: string): string | null; // normalised id, or null = invalid
  getOrder(orderId: string): Promise<OrderData>;
  thumbnails(order: OrderData): Promise<Record<string, string>>; // by orderItemId
  index: Pick<OrderSync, 'sync'>; // run before numbering
  numberOnConfirm?: true; // no index to rank in: the number is given at confirm, per day, in confirm order
  uploads: boolean; // open-requests list + upload to the platform
}
export type Platforms = Partial<Record<PlatformId, Platform>>;

export class PlatformDisabledError extends Error {}

const find = (platforms: Platforms, id: string): Platform | undefined =>
  Object.hasOwn(platforms, id) ? platforms[id as PlatformId] : undefined; // hasOwn: 'constructor' is no platform

export function platformOf(platforms: Platforms, id: string): Platform {
  const p = find(platforms, id);
  if (!p) throw new PlatformDisabledError();
  return p;
}

// False for unknown and disabled platforms too.
export const hasUploads = (platforms: Platforms, id: string): boolean => find(platforms, id)?.uploads ?? false;
