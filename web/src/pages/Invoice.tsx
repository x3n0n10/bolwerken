import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { errorText, getInvoice, getInvoicePdf, invoicePdfUrl, refreshUpload, upload } from '../api.ts';
import PdfView from '../components/PdfView.tsx';
import { useConfig } from '../tz.ts';
import { useLoad } from '../useLoad.ts';

const STATUS: Record<string, string> = { none: 'Niet geüpload', processing: 'Bezig…', success: 'Geüpload', failed: 'Mislukt' };
const MAX_POLLS = 60; // 5 minutes, matches the server's give-up

const open = (url: string) => window.open(url, '_blank');

// Desktop: print the already-fetched PDF through a hidden iframe; touch devices (or any failure): open it in a tab.
function print(pdf: Blob) {
  const url = URL.createObjectURL(pdf);
  const done = () => setTimeout(() => URL.revokeObjectURL(url), 60_000);
  if (matchMedia('(pointer: coarse)').matches) { open(url); done(); return; }
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;width:0;height:0;border:0';
  f.onload = () => {
    try { f.contentWindow!.print(); } catch { open(url); }
    setTimeout(() => f.remove(), 60_000);
  };
  f.src = url;
  document.body.appendChild(f);
  done();
}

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

  if (inv.error) return <p role="alert" className="text-red-700">{inv.error}</p>;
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
        <button className="btn-secondary" disabled={!pdf.data} onClick={() => print(pdf.data!)}>Afdrukken</button>
        {!allDone && <button className="btn-secondary" disabled={busy || readOnly} onClick={() => run(upload)}>Uploaden naar bol</button>}
      </div>
      {readOnly && <p className="text-sm text-slate-600">Alleen-lezen modus: uploaden naar bol is uitgeschakeld.</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {uploads.length > 0 && (
        <section className="card">
          <ul className="space-y-1">
            {uploads.map((u) => <li key={u.shipment_id} className="flex justify-between gap-2"><span className="break-all">Zending {u.shipment_id}</span><span>{STATUS[u.status] ?? u.status}</span></li>)}
          </ul>
          <button className="btn-secondary mt-3" disabled={busy || readOnly} onClick={() => run(refreshUpload)}>Status opnieuw controleren</button>
        </section>
      )}
      {pdf.error && <p role="alert" className="text-red-700">{pdf.error}</p>}
      {pdf.data && <PdfView data={pdf.data} />}
    </div>
  );
}
