import { Link, Route, Routes } from 'react-router-dom';
import { getConfig } from './api.ts';
import { TzContext } from './tz.ts';
import { useLoad } from './useLoad.ts';
import Home from './pages/Home.tsx';
import Order from './pages/Order.tsx';

// History, Settings, Preview and Invoice arrive in later tasks.
const Soon = () => <p className="text-slate-600">Deze pagina komt binnenkort.</p>;

export default function App() {
  const cfg = useLoad(() => getConfig(), []);
  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <nav className="mx-auto flex max-w-3xl items-center gap-2 px-4">
          <Link to="/" className="mr-auto flex min-h-[44px] items-center text-lg font-semibold">Bolwerken</Link>
          <Link to="/historie" className="flex min-h-[44px] items-center px-2 text-blue-700">Historie</Link>
          <Link to="/instellingen" className="flex min-h-[44px] items-center px-2 text-blue-700">Instellingen</Link>
        </nav>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">
        {cfg.error && <p role="alert" className="text-red-700">{cfg.error} <button className="btn-secondary ml-2" onClick={cfg.reload}>Opnieuw</button></p>}
        {cfg.data && <TzContext.Provider value={cfg.data.tz}><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/bestelling/:orderId" element={<Order />} />
          <Route path="/bestelling/:orderId/voorbeeld" element={<Soon />} />
          <Route path="/factuur/:number" element={<Soon />} />
          <Route path="/historie" element={<Soon />} />
          <Route path="/instellingen" element={<Soon />} />
          <Route path="*" element={<p>Pagina niet gevonden.</p>} />
        </Routes></TzContext.Provider>}
      </main>
    </>
  );
}
