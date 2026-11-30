import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getRequests } from '../api.ts';
import { useTz } from '../tz.ts';
import { useLoad } from '../useLoad.ts';
import { formatDate } from '../../../server/src/format.ts';
import { normalizeOrderId } from '../../../server/src/bol/api.ts';
import { Bol } from '../components/Bol.tsx';

const STATUS: Record<string, string> = { OPEN: 'Open', UPLOAD_ERROR: 'Uploadfout' };

export default function Home() {
  const nav = useNavigate();
  const tz = useTz();
  const [value, setValue] = useState('');
  const refresh = useRef(false);
  const { data: list, error, loading, reload } = useLoad((s) => getRequests(refresh.current, s), []);
  const load = (r: boolean) => { refresh.current = r; reload(); };

  const id = normalizeOrderId(value);
  return (
    <div className="space-y-8">
      <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); if (id) nav(`/bestelling/${encodeURIComponent(id)}`); }}>
        <label htmlFor="order" className="block font-medium">Bestelnummer</label>
        <div className="flex gap-2">
          <input id="order" inputMode="text" autoCapitalize="characters" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)}
            className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-300 px-3" placeholder="bijv. A2K8290LP8" />
          <button className="btn-primary" disabled={!id}>Open</button>
        </div>
      </form>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Open factuurverzoeken</h2>
          <button className="btn-secondary" onClick={() => load(true)} disabled={loading}>Vernieuwen</button>
        </div>
        {loading && <p aria-live="polite" className="text-slate-600"><Bol>bol is druk, even geduld…</Bol></p>}
        {error && <p role="alert" className="text-red-700"><Bol>{error}</Bol> <button className="underline" onClick={() => load(false)}>Opnieuw</button></p>}
        {!loading && !error && list?.length === 0 && <p className="text-slate-600">Geen open verzoeken.</p>}
        <ul className="space-y-2">
          {list?.map((r) => (
            <li key={r.orderId}>
              <Link to={`/bestelling/${encodeURIComponent(r.orderId)}`} className="card flex min-h-[44px] items-center justify-between gap-3">
                <span className="font-medium">{r.orderId}</span>
                <span className="text-right text-sm text-slate-600">
                  {r.invoiceNumber ? `Factuur ${r.invoiceNumber}` : r.requestedAt && formatDate(r.requestedAt, tz)}
                  <br />{STATUS[r.status] ?? r.status}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
