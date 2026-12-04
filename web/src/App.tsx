import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { getConfig } from './api.ts';
import { ConfigContext } from './tz.ts';
import { useLoad } from './useLoad.ts';
import { applyPlatform, readPlatform } from './platforms.ts';
import { Bol } from './components/Bol.tsx';
import { Shell } from './components/Shell.tsx';

export default function App() {
  // Before any page renders: a saved platform that is no longer enabled falls back to the first enabled one.
  const cfg = useLoad(() => getConfig().then((c) => { applyPlatform(readPlatform(c.platforms.map((p) => p.id))); return c; }), []);
  return (
    <Shell>
      {cfg.error && <p role="alert" className="text-err"><Bol>{cfg.error}</Bol> <button className="btn-secondary ml-2" onClick={cfg.reload}>Opnieuw</button></p>}
      {cfg.data && <ConfigContext.Provider value={cfg.data}><Suspense fallback={<p className="text-muted">Laden…</p>}><Outlet /></Suspense></ConfigContext.Provider>}
    </Shell>
  );
}
