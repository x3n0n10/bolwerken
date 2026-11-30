import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { invoicePath, orderPath } from '../nav.ts';
import { ApiError, confirm, errorText, preview } from '../api.ts';
import PdfView from '../components/PdfView.tsx';
import { Bol } from '../components/Bol.tsx';

export default function Preview() {
  const { orderId = '' } = useParams();
  const [q] = useSearchParams();
  const snapshotId = q.get('s') ?? '';
  const nav = useNavigate();
  const [pdf, setPdf] = useState<Blob | null>(null);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(!snapshotId);
  const [busy, setBusy] = useState(false); // confirm request in flight

  const fail = (e: unknown) => {
    if (e instanceof ApiError && e.status === 410) setExpired(true);
    else setError(errorText(e));
  };

  useEffect(() => {
    if (!snapshotId) return;
    const ac = new AbortController();
    preview(snapshotId, ac.signal)
      .then((b) => { setPdf(b); setError(''); })
      .catch((e) => { if (!ac.signal.aborted) fail(e); });
    return () => ac.abort();
  }, [snapshotId]);

  if (expired) return (
    <div className="space-y-3">
      <p role="alert">Deze bestelling is verlopen. Laad de bestelling opnieuw.</p>
      <button className="btn-primary" onClick={() => nav(orderPath(orderId), { viewTransition: true })}>Bestelling opnieuw laden</button>
    </div>
  );

  const confirmNow = async () => {
    setBusy(true);
    try { nav(invoicePath((await confirm(snapshotId)).invoiceNumber), { viewTransition: true }); }
    catch (e) { fail(e); setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Voorbeeld</h1>
      {error && <p role="alert" className="text-err"><Bol>{error}</Bol></p>}
      <div className="flex gap-2">
        <button className="btn-secondary" onClick={() => nav(orderPath(orderId), { viewTransition: true })}>Terug</button>
        <button className="btn-primary" disabled={busy || !pdf} onClick={confirmNow}>Bevestigen</button>
      </div>
      {pdf && <PdfView data={pdf} />}
      {!pdf && !error && <p role="status" className="text-muted">Voorbeeld maken…</p>}
    </div>
  );
}
