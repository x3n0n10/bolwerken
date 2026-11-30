import { lazy, Suspense } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { getConfig } from './api.ts';
import { ConfigContext } from './tz.ts';
import { useLoad } from './useLoad.ts';
import Home from './pages/Home.tsx';
import Order from './pages/Order.tsx';
import { Bol } from './components/Bol.tsx';
const Preview = lazy(() => import('./pages/Preview.tsx')); // keeps pdfjs out of the entry bundle
const Invoice = lazy(() => import('./pages/Invoice.tsx'));
const History = lazy(() => import('./pages/History.tsx'));
const Settings = lazy(() => import('./pages/Settings.tsx'));

export default function App() {
  const cfg = useLoad(() => getConfig(), []);
  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <nav className="mx-auto flex max-w-3xl items-center gap-2 px-4">
          <Link to="/" className="mr-auto flex min-h-[44px] items-center text-lg font-semibold"><Bol>Bolwerken</Bol></Link>
          <Link to="/historie" className="flex min-h-[44px] items-center px-2 text-blue-700">Historie</Link>
          <Link to="/instellingen" className="flex min-h-[44px] items-center px-2 text-blue-700">Instellingen</Link>
        </nav>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">
        {cfg.error && <p role="alert" className="text-red-700"><Bol>{cfg.error}</Bol> <button className="btn-secondary ml-2" onClick={cfg.reload}>Opnieuw</button></p>}
        {cfg.data && <ConfigContext.Provider value={cfg.data}><Suspense fallback={<p className="text-slate-600">Laden…</p>}><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/bestelling/:orderId" element={<Order />} />
          <Route path="/bestelling/:orderId/voorbeeld" element={<Preview />} />
          <Route path="/factuur/:number" element={<Invoice />} />
          <Route path="/historie" element={<History />} />
          <Route path="/instellingen" element={<Settings />} />
          <Route path="*" element={<p>Pagina niet gevonden.</p>} />
        </Routes></Suspense></ConfigContext.Provider>}
      </main>
    </>
  );
}
