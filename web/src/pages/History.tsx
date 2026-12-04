import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { invoicePath } from '../nav.ts';
import { getInvoices } from '../api.ts';
import { useConfig } from '../tz.ts';
import { uploadStatus } from '../uploadStatus.ts';
import { useLoad } from '../useLoad.ts';
import { formatDate, formatEuro } from '../../../server/src/format.ts';
import { PLATFORMS, uploadsFor } from '../platforms.ts';
import { Bol } from '../components/Bol.tsx';

// Mobile: stacked card. >=640px: the same list becomes one grid row per invoice (columns match the header).
const GRID = 'sm:grid sm:grid-cols-[10rem_6rem_7rem_1fr_6rem_8rem] sm:items-center sm:gap-x-3';

export default function History() {
  const { tz, platforms } = useConfig();
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useLoad(() => getInvoices(), []);
  const rows = useMemo(() => (data ?? []).map((i) => {
    const date = formatDate(i.issued_at, tz), total = formatEuro(i.total_incl_vat);
    const p = PLATFORMS.find((x) => x.id === i.platform)!;
    return { ...i, p, uploads: uploadsFor(platforms, i.platform), date, total, search: [p.label, i.invoice_number, date, i.order_number, i.customer_name, total].join('\n').toLowerCase() };
  }), [data, tz, platforms]);
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => rows.filter((r) => r.search.includes(needle)), [rows, needle]);

  return (
    <div className="space-y-4">
      <h1 className="title">Historie</h1>
      <div className="relative">
        <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
        </svg>
        <input type="search" aria-label="Zoeken" placeholder="Zoek op nummer, datum, bestelling, klant of bedrag" value={q} onChange={(e) => setQ(e.target.value)}
          className="field pl-11" />
      </div>
      {loading && <p aria-live="polite" className="text-muted">Laden…</p>}
      {error && <p role="alert" className="text-err"><Bol>{error}</Bol> <button className="underline" onClick={reload}>Opnieuw</button></p>}
      {data && !rows.length && <p className="text-muted">Nog geen facturen.</p>}
      {data && rows.length > 0 && !shown.length && <p className="text-muted">Geen facturen gevonden.</p>}
      {shown.length > 0 && (
        <div className="group sm:card sm:p-0">
          <div aria-hidden className={`hidden border-b border-sep px-4 py-2 text-sm text-muted ${GRID}`}>
            <span>Factuur</span><span>Datum</span><span>Bestelling</span><span>Klant</span><span className="text-right">Totaal</span><span>Status</span>
          </div>
          <ul>
            {shown.map((r) => {
              const [label, cls] = uploadStatus(r.uploadStatus);
              return (
                <li key={r.id} className="border-t border-sep first:border-0">
                  <Link to={invoicePath(r.invoice_number)} viewTransition
                    className={`row flex-wrap justify-between gap-x-3 py-3 sm:py-2 sm:hover:bg-sep/40 ${GRID}`}>
                    <span className="flex items-center gap-2">
                      <span className={`chip ${r.p.badge}`} role="img" aria-label={r.p.label}>{r.p.letter}</span>
                      <span className="font-medium">{r.invoice_number}</span>
                    </span>
                    <span className="text-sm text-muted sm:text-base sm:text-inherit">{r.date}</span>
                    <span className="text-sm text-muted sm:text-base sm:text-inherit">{r.order_number}</span>
                    <span className="w-full truncate sm:w-auto">{r.customer_name}</span>
                    <span className="font-medium sm:text-right sm:font-normal">{r.total}</span>
                    <span>{r.uploads ? <span className={`chip ${cls}`}>{label}</span> : <span className="text-muted">—</span>}</span>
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
