import { matchPath } from 'react-router-dom';
import type { PlatformId } from '../../server/src/orders.ts';
import { normalizeWooOrderId } from '../../server/src/woo/id.ts';

export type Tab = 'start' | 'historie' | 'instellingen';
export type RouteMeta = {
  path: string;
  tab: Tab;
  level: 0 | 1 | 2 | 3;
  hero?: true;
  wide?: true;
  parent?: { label: string; to: (params: Record<string, string | undefined>) => string };
};

export const ROUTES = [
  { path: '/', tab: 'start', level: 0, hero: true },
  { path: '/bestelling/:platform/:orderId', tab: 'start', level: 1, wide: true, parent: { label: 'Start', to: () => '/' } },
  { path: '/bestelling/:platform/:orderId/voorbeeld', tab: 'start', level: 2, parent: { label: 'Bestelling', to: (p) => orderPath(p.platform as PlatformId, p.orderId!) } },
  { path: '/factuur/:number', tab: 'historie', level: 3, parent: { label: 'Historie', to: () => '/historie' } },
  { path: '/historie', tab: 'historie', level: 0 },
  { path: '/instellingen', tab: 'instellingen', level: 0 },
] as const satisfies readonly RouteMeta[];

// Woo numbers are often typed as #1234; the route reads better without the #.
export const orderPath = (platform: PlatformId, id: string) => `/bestelling/${platform}/${encodeURIComponent(platform === 'woo' ? normalizeWooOrderId(id) ?? id.trim() : id)}`;
export const previewPath = (platform: PlatformId, id: string, snapshotId: string) => `${orderPath(platform, id)}/voorbeeld?s=${encodeURIComponent(snapshotId)}`;
export const invoicePath = (number: string) => `/factuur/${encodeURIComponent(number)}`;

export const TABS: { tab: Tab; label: string; to: string }[] = [
  { tab: 'start', label: 'Start', to: '/' },
  { tab: 'historie', label: 'Historie', to: '/historie' },
  { tab: 'instellingen', label: 'Instellingen', to: '/instellingen' },
];

export function metaFor(pathname: string): { meta: RouteMeta; params: Record<string, string | undefined> } | null {
  for (const meta of ROUTES) {
    const hit = matchPath(meta.path, pathname);
    if (hit) return { meta, params: hit.params };
  }
  return null;
}

export function direction(from: RouteMeta | undefined, to: RouteMeta | undefined): 'push' | 'back' | 'fade' {
  if (!from || !to) return 'fade';
  if (from.tab !== to.tab && to.level === 0) return 'fade';
  return to.level > from.level ? 'push' : to.level < from.level ? 'back' : 'fade';
}
