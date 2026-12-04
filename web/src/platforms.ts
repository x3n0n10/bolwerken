// Selected platform, saved per device. public/theme.js applies a saved choice before first paint.
import { useLayoutEffect } from 'react';
import type { PlatformId } from '../../server/src/orders.ts';
import type { Root } from './appearance.ts';

export const PLATFORMS: { id: PlatformId; label: string; letter: string; placeholder: string }[] = [
  { id: 'bol', label: 'bol', letter: 'B', placeholder: 'Bestelnummer' },
  { id: 'woo', label: 'Woo', letter: 'W', placeholder: 'Bestelnummer (#1234)' },
];
const KEY = 'platform';

export function readPlatform(enabled: PlatformId[], storage: Pick<Storage, 'getItem'> = localStorage): PlatformId {
  try {
    const p = storage.getItem(KEY);
    if (enabled.includes(p as PlatformId)) return p as PlatformId;
  } catch { /* private mode or blocked storage */ }
  return enabled[0];
}

export function savePlatform(id: PlatformId, storage: Pick<Storage, 'setItem'> = localStorage) {
  try { storage.setItem(KEY, id); } catch { /* not saved; still applied for this visit */ }
}

export function applyPlatform(id: PlatformId, root: Root = document.documentElement) {
  root.dataset.platform = id;
}

// Pages about one order or invoice take that platform's colours; leaving restores the choice shown before.
export function usePlatformTheme(id: PlatformId | undefined) {
  useLayoutEffect(() => {
    if (!id) return;
    const root = document.documentElement;
    const prev = root.dataset.platform;
    applyPlatform(id, root);
    return () => { if (prev) applyPlatform(prev as PlatformId, root); else delete root.dataset.platform; };
  }, [id]);
}
