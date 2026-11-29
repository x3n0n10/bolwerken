import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError, confirm, errorText, preview } from '../api.ts';
import PdfView from '../components/PdfView.tsx';
import { parseEuro } from '../euro.ts';

export default function Preview() {
  const { orderId = '' } = useParams();
  const [q] = useSearchParams();
  const snapshotId = q.get('s') ?? '';
  const askShipping = q.get('ship') === '1'; // set by Order when bol gave no shipping cost
  const nav = useNavigate();
  const [text, setText] = useState('');
  const [pdf, setPdf] = useState<Blob | null>(null);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(!snapshotId);
  const [busy, setBusy] = useState(false); // confirm request in flight
  const [pending, setPending] = useState(true); // debounce or preview request in flight
  const cents = parseEuro(text);

  const fail = (e: unknown) => {
    if (e instanceof ApiError && e.status === 410) setExpired(true);
    else setError(errorText(e));
  };

  useEffect(() => {
    if (!snapshotId || cents === undefined) { setPending(false); return; }
    const ac = new AbortController();
    setPending(true);
    const t = setTimeout(() => {
      preview(snapshotId, cents, ac.signal)
        .then((b) => { setPdf(b); setError(''); setPending(false); })
        .catch((e) => { if (!ac.signal.aborted) { setPdf(null); fail(e); setPending(false); } });
    }, 400);
    return () => { ac.abort(); clearTimeout(t); }; // the next run sets pending again
  }, [snapshotId, cents]);

  if (expired) return (
    <div className="space-y-3">
      <p role="alert">Deze bestelling is verlopen. Laad de bestelling opnieuw.</p>
      <button className="btn-primary" onClick={() => nav(`/bestelling/${encodeURIComponent(orderId)}`)}>Bestelling opnieuw laden</button>
    </div>
  );

  const bad = cents === undefined;
  const confirmNow = async () => {
    setBusy(true);
    try { nav(`/factuur/${encodeURIComponent((await confirm(snapshotId, cents!)).invoiceNumber)}`); }
    catch (e) { fail(e); setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Voorbeeld</h1>
      {askShipping && (
        <label className="block">
          <span className="block font-medium">Verzendkosten (incl. btw)</span>
          <input inputMode="decimal" className="mt-1 min-h-[44px] w-40 rounded-lg border border-slate-300 px-3" placeholder="0,00" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={bad} />
          {bad && <span role="alert" className="ml-2 text-red-700">Vul een bedrag in, bijvoorbeeld 4,95</span>}
        </label>
      )}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-secondary" onClick={() => nav(`/bestelling/${encodeURIComponent(orderId)}`)}>Terug</button>
        <button className="btn-primary" disabled={busy || pending || bad || !pdf} onClick={confirmNow}>Bevestigen</button>
      </div>
      {pdf && <PdfView data={pdf} />}
      {!pdf && !error && <p role="status" className="text-slate-600">Voorbeeld maken…</p>}
    </div>
  );
}
