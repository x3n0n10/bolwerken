import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { orderPath } from '../nav.ts';
import { getRequests } from '../api.ts';
import { useTz } from '../tz.ts';
import { useLoad } from '../useLoad.ts';
import { formatDate } from '../../../server/src/format.ts';
import { normalizeOrderId } from '../../../server/src/bol/api.ts';
import { Bol } from '../components/Bol.tsx';

const STATUS: Record<string, [string, string]> = { OPEN: ['Open', 'bg-tint/10 text-tint'], UPLOAD_ERROR: ['Uploadfout', 'bg-err/15 text-err'] };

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
      <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); if (id) nav(orderPath(id), { viewTransition: true }); }}>
        <label htmlFor="order" className="block font-medium">Bestelnummer</label>
        <div className="flex gap-2">
          <input id="order" inputMode="text" autoCapitalize="characters" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)}
            className="min-w-0 flex-1 field" placeholder="bijv. A2K8290LP8" />
          <button className="btn-primary" disabled={!id}>Open</button>
        </div>
      </form>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Open factuurverzoeken</h2>
          <button className="btn-secondary" onClick={() => load(true)} disabled={loading}>Vernieuwen</button>
        </div>
        {loading && <p aria-live="polite" className="text-muted"><Bol>bol is druk, even geduld…</Bol></p>}
        {error && <p role="alert" className="text-err"><Bol>{error}</Bol> <button className="underline" onClick={() => load(false)}>Opnieuw</button></p>}
        {!loading && !error && list?.length === 0 && <p className="text-muted">Geen open verzoeken.</p>}
        <ul className="space-y-2">
          {list?.map((r) => {
            const [label, cls] = STATUS[r.status] ?? [r.status, 'bg-muted/15 text-muted'];
            return (
            <li key={r.orderId}>
              <Link to={orderPath(r.orderId)} viewTransition className="card flex min-h-[44px] items-center justify-between gap-3">
                <span className="font-medium">{r.orderId}</span>
                <span className="text-right text-sm text-muted">
                  {r.invoiceNumber ? `Factuur ${r.invoiceNumber}` : r.requestedAt && formatDate(r.requestedAt, tz)}
                  <br /><span className={`chip ${cls}`}>{label}</span>
                </span>
              </Link>
            </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
