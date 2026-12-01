// Applies the saved light/dark choice before the app renders (no flash). Mirrors readTheme in src/appearance.ts.
try { var t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch (e) {}
