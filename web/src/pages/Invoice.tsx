import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { errorText, getInvoice, getInvoicePdf, invoicePdfUrl, refreshUpload, upload } from '../api.ts';
import PdfView from '../components/PdfView.tsx';
import { useConfig } from '../tz.ts';
import { uploadStatus } from '../uploadStatus.ts';
import { useLoad } from '../useLoad.ts';
import { Bol } from '../components/Bol.tsx';

const MAX_POLLS = 60; // 5 minutes, matches the server's give-up

export default function Invoice() {
  const { number = '' } = useParams();
  const { readOnly } = useConfig();
  const inv = useLoad(() => getInvoice(number), [number]);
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

  if (!inv.data && inv.error) return <p role="alert" className="text-red-700"><Bol>{inv.error}</Bol></p>;
  if (!inv.data) return <p className="text-slate-600">Laden…</p>;

  const uploads = inv.data.uploads;
  const allDone = uploads.length > 0 && uploads.every((u) => u.status === 'success');
  const run = async (f: (n: string) => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await f(number); inv.reload(); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Factuur {inv.data.invoice_number}</h1>
      <div className="flex flex-wrap gap-2">
        <a className="btn-primary" href={invoicePdfUrl(number, true)}>Downloaden</a>
        {/* the browser's PDF viewer prints; a hidden iframe prints blank or fails silently */}
        <button className="btn-secondary" onClick={() => window.open(invoicePdfUrl(number), '_blank')}>Afdrukken</button>
        {!allDone && <button className="btn-secondary" disabled={busy || readOnly || !inv.data.requested} onClick={() => run(upload)}><Bol>Uploaden naar bol</Bol></button>}
      </div>
      {!allDone && !readOnly && !inv.data.requested && <p className="text-sm text-slate-600"><Bol>Uploaden kan alleen bij een open factuurverzoek van bol.</Bol></p>}
      {readOnly && <p className="text-sm text-slate-600"><Bol>Alleen-lezen modus: uploaden naar bol is uitgeschakeld.</Bol></p>}
      {inv.error && <p className="text-sm text-slate-600">Kon status niet verversen.</p>}
      {error && <p role="alert" className="text-red-700"><Bol>{error}</Bol></p>}
      {uploads.length > 0 && (
        <section className="card">
          <ul className="space-y-1">
            {uploads.map((u) => <li key={u.shipment_id} className="flex justify-between gap-2"><span className="break-all">Zending {u.shipment_id}</span><span>{uploadStatus(u.status)[0]}</span></li>)}
          </ul>
          <button className="btn-secondary mt-3" disabled={busy || readOnly} onClick={() => run(refreshUpload)}>Status opnieuw controleren</button>
        </section>
      )}
      {pdf.error && <p role="alert" className="text-red-700"><Bol>{pdf.error}</Bol></p>}
      {pdf.data && <PdfView data={pdf.data} />}
    </div>
  );
}
