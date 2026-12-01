// Light/dark/system choice, saved per device. public/theme.js applies a saved choice before first paint.
export type Theme = 'system' | 'light' | 'dark';
export const THEMES: [Theme, string][] = [['system', 'Systeem'], ['light', 'Licht'], ['dark', 'Donker']];
const KEY = 'theme';
type Root = { dataset: Record<string, string | undefined> };

export function readTheme(storage: Pick<Storage, 'getItem'> = localStorage): Theme {
  try {
    const t = storage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch { return 'system'; } // private mode or blocked storage
}

export function applyTheme(t: Theme, root: Root = document.documentElement) {
  if (t === 'system') delete root.dataset.theme; else root.dataset.theme = t;
}

export function saveTheme(t: Theme, storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage, root: Root = document.documentElement) {
  applyTheme(t, root);
  try { if (t === 'system') storage.removeItem(KEY); else storage.setItem(KEY, t); } catch { /* not saved; still applied for this visit */ }
}

export const themeColor = (scheme: 'light' | 'dark', hero: boolean) =>
  hero ? (scheme === 'dark' ? '#12129a' : '#0000c8') : (scheme === 'dark' ? '#0b0c14' : '#f4f5fa');

// Status bar colour: each theme-color meta keeps its media query; a forced theme overrides both.
export function syncThemeColor(hero: boolean) {
  const forced = document.documentElement.dataset.theme as 'light' | 'dark' | undefined;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    m.content = themeColor(forced ?? (m.media.includes('dark') ? 'dark' : 'light'), hero);
  });
}
