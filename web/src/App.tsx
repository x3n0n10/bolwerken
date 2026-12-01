import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { getConfig } from './api.ts';
import { ConfigContext } from './tz.ts';
import { useLoad } from './useLoad.ts';
import { Bol } from './components/Bol.tsx';
import { Shell } from './components/Shell.tsx';

export default function App() {
  const cfg = useLoad(() => getConfig(), []);
  return (
    <Shell>
      {cfg.error && <p role="alert" className="text-err"><Bol>{cfg.error}</Bol> <button className="btn-secondary ml-2" onClick={cfg.reload}>Opnieuw</button></p>}
      {cfg.data && <ConfigContext.Provider value={cfg.data}><Suspense fallback={<p className="text-muted">Laden…</p>}><Outlet /></Suspense></ConfigContext.Provider>}
    </Shell>
  );
}
