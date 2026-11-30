import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getInvoices } from '../api.ts';
import { useTz } from '../tz.ts';
import { uploadStatus } from '../uploadStatus.ts';
import { useLoad } from '../useLoad.ts';
import { formatDate, formatEuro } from '../../../server/src/format.ts';
import { Bol } from '../components/Bol.tsx';

// Mobile: stacked card. >=640px: the same list becomes one grid row per invoice (columns match the header).
const GRID = 'sm:grid sm:grid-cols-[7rem_6rem_7rem_1fr_6rem_8rem] sm:items-center sm:gap-x-3';

export default function History() {
  const tz = useTz();
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useLoad(() => getInvoices(), []);
  const rows = useMemo(() => (data ?? []).map((i) => {
    const date = formatDate(i.issued_at, tz), total = formatEuro(i.total_incl_vat);
    return { ...i, date, total, search: [i.invoice_number, date, i.order_number, i.customer_name, total].join('\n').toLowerCase() };
  }), [data, tz]);
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => rows.filter((r) => r.search.includes(needle)), [rows, needle]);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Historie</h1>
      <input type="search" aria-label="Zoeken" placeholder="Zoek op nummer, datum, bestelling, klant of bedrag" value={q} onChange={(e) => setQ(e.target.value)}
        className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3" />
      {loading && <p aria-live="polite" className="text-slate-600">Laden…</p>}
      {error && <p role="alert" className="text-red-700"><Bol>{error}</Bol> <button className="underline" onClick={reload}>Opnieuw</button></p>}
      {data && !rows.length && <p className="text-slate-600">Nog geen facturen.</p>}
      {data && rows.length > 0 && !shown.length && <p className="text-slate-600">Geen facturen gevonden.</p>}
      {shown.length > 0 && (
        <div>
          <div aria-hidden className={`hidden border-b border-slate-300 px-4 pb-2 text-sm text-slate-600 ${GRID}`}>
            <span>Factuur</span><span>Datum</span><span>Bestelling</span><span>Klant</span><span className="text-right">Totaal</span><span>Status</span>
          </div>
          <ul className="space-y-2 sm:space-y-0">
            {shown.map((r) => {
              const [label, cls] = uploadStatus(r.uploadStatus);
              return (
                <li key={r.id}>
                  <Link to={`/factuur/${encodeURIComponent(r.invoice_number)}`}
                    className={`card flex min-h-[44px] flex-wrap items-center justify-between gap-x-3 sm:rounded-none sm:border-0 sm:border-b sm:px-4 sm:py-2 sm:shadow-none sm:hover:bg-slate-50 ${GRID}`}>
                    <span className="font-medium">{r.invoice_number}</span>
                    <span className="text-sm text-slate-600 sm:text-base sm:text-inherit">{r.date}</span>
                    <span className="text-sm text-slate-600 sm:text-base sm:text-inherit">{r.order_number}</span>
                    <span className="w-full truncate sm:w-auto">{r.customer_name}</span>
                    <span className="font-medium sm:text-right sm:font-normal">{r.total}</span>
                    <span><span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-sm ${cls}`}>{label}</span></span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
