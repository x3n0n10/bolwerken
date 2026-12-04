// Applies the saved light/dark choice and platform before the app renders (no flash). Mirrors readTheme in src/appearance.ts
// and readPlatform in src/platforms.ts (the app re-checks the platform against the enabled list once the config loads).
try { var t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  var p = localStorage.getItem('platform'); if (p === 'bol' || p === 'woo' || p === 'vinted') document.documentElement.dataset.platform = p; } catch (e) {}
