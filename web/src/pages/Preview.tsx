import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { invoicePath, orderPath } from '../nav.ts';
import { ApiError, confirm, errorText, preview } from '../api.ts';
import PdfView from '../components/PdfView.tsx';
import { Bol } from '../components/Bol.tsx';
import { usePlatformTheme } from '../platforms.ts';
import type { PlatformId } from '../../../server/src/orders.ts';

export default function Preview() {
  const { platform = 'bol', orderId = '' } = useParams<{ platform: PlatformId; orderId: string }>();
  usePlatformTheme(platform);
  const [q] = useSearchParams();
  const snapshotId = q.get('s') ?? '';
  const nav = useNavigate();
  const [pdf, setPdf] = useState<Blob | null>(null);
  const [shown, setShown] = useState(''); // the invoice number in the preview
  const [reload, setReload] = useState(0);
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
      .then((p) => { setPdf(p.pdf); setShown(p.invoiceNumber); })
      .catch((e) => { if (!ac.signal.aborted) fail(e); });
    return () => ac.abort();
  }, [snapshotId, reload]);

  if (expired) return (
    <div className="space-y-3">
      <p role="alert">Deze bestelling is verlopen. Laad de bestelling opnieuw.</p>
      <button className="btn-primary" onClick={() => nav(orderPath(platform, orderId), { viewTransition: true })}>Bestelling opnieuw laden</button>
    </div>
  );

  const confirmNow = async () => {
    setBusy(true);
    setError('');
    try { nav(invoicePath((await confirm(snapshotId, shown)).invoiceNumber), { viewTransition: true }); }
    catch (e) {
      fail(e); setBusy(false);
      // the number moved since the preview: show the current one, keeping the message
      if (e instanceof ApiError && e.body.numberChanged === true) { setPdf(null); setReload((n) => n + 1); }
    }
  };
  return (
    <div className="space-y-4">
      <h1 className="title">Voorbeeld</h1>
      {error && <p role="alert" className="text-err"><Bol>{error}</Bol></p>}
      <button className="btn-primary" disabled={busy || !pdf} onClick={confirmNow}>Voorbeeld is in orde, bevestigen</button>
      {pdf && <PdfView data={pdf} />}
      {!pdf && !error && <p role="status" className="text-muted">Voorbeeld maken…</p>}
    </div>
  );
}
