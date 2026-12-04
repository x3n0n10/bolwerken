import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { errorText, getInvoice, getInvoicePdf, invoicePdfUrl, upload } from '../api.ts';
import PdfView from '../components/PdfView.tsx';
import { useConfig } from '../tz.ts';
import { uploadsFor, usePlatformTheme } from '../platforms.ts';
import { uploadStatus } from '../uploadStatus.ts';
import { useLoad } from '../useLoad.ts';
import { Bol } from '../components/Bol.tsx';

const MAX_POLLS = 60; // 5 minutes, matches the server's give-up

export default function Invoice() {
  const { number = '' } = useParams();
  const { readOnly, platforms } = useConfig();
  const inv = useLoad(() => getInvoice(number), [number]);
  usePlatformTheme(inv.data?.platform);
  const pdf = useLoad((s) => getInvoicePdf(number, s), [number]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const processing = inv.data?.uploads.some((u) => u.status === 'processing');
  useEffect(() => {
    if (!processing) return;
    let ticks = 0;
    const t = setInterval(() => { if (++ticks > MAX_POLLS) clearInterval(t); else inv.reload(); }, 5000);
    return () => clearInterval(t);
  }, [processing]);

  if (!inv.data && inv.error) return <p role="alert" className="text-err"><Bol>{inv.error}</Bol></p>;
  if (!inv.data) return <p className="text-muted">Laden…</p>;

  const canUpload = uploadsFor(platforms, inv.data.platform);
  const uploads = inv.data.uploads;
  const allDone = uploads.length > 0 && uploads.every((u) => u.status === 'success');
  const [statusLabel, statusCls] = uploadStatus(inv.data.uploadStatus);
  const run = async (f: (n: string) => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await f(number); inv.reload(); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <h1 className="title tabular-nums">Factuur {inv.data.invoice_number} voor bestelnummer {inv.data.order_number}</h1>
      <div className="flex flex-wrap gap-2">
        <a className="btn-primary" href={invoicePdfUrl(number, true)}>Downloaden</a>
        {/* the browser's PDF viewer prints; a hidden iframe prints blank or fails silently */}
        <button className="btn-secondary" onClick={() => window.open(invoicePdfUrl(number), '_blank')}>Afdrukken</button>
        {canUpload && !allDone && <button className="btn-secondary" disabled={busy || readOnly || !inv.data.requested} onClick={() => run(upload)}><Bol>Uploaden naar bol en verstuur naar klant</Bol></button>}
      </div>
      {canUpload && <>
        {!allDone && !readOnly && !inv.data.requested && <p className="text-sm text-muted"><Bol>Uploaden kan alleen bij een open factuurverzoek van bol.</Bol></p>}
        {readOnly && <p className="text-sm text-muted"><Bol>Alleen-lezen modus: uploaden naar bol is uitgeschakeld.</Bol></p>}
      </>}
      {inv.error && <p className="text-sm text-muted">Kon status niet verversen.</p>}
      {error && <p role="alert" className="text-err"><Bol>{error}</Bol></p>}
      {canUpload && inv.data.uploadStatus !== 'none' && (
        <p className="text-sm"><Bol>Upload naar bol:</Bol> <span className={`chip ${statusCls}`}>{statusLabel}</span></p>
      )}
      {pdf.error && <p role="alert" className="text-err"><Bol>{pdf.error}</Bol></p>}
      {pdf.data && <PdfView data={pdf.data} />}
    </div>
  );
}
