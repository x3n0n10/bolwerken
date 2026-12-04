import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { orderPath } from '../nav.ts';
import { getRequests } from '../api.ts';
import { useConfig, useTz } from '../tz.ts';
import { applyPlatform, PLATFORMS, readPlatform, savePlatform } from '../platforms.ts';
import { syncThemeColor } from '../appearance.ts';
import { Segmented } from '../components/Segmented.tsx';
import { useLoad } from '../useLoad.ts';
import { formatDate } from '../../../server/src/format.ts';
import { normalizeOrderId } from '../../../server/src/bol/api.ts';
import { waitingHint } from '../hint.ts';
import { Hero } from '../components/Shell.tsx';
import { Bol } from '../components/Bol.tsx';
import { VintedForm } from '../components/VintedForm.tsx';

const STATUS: Record<string, [string, string]> = { OPEN: ['Open', 'bg-tint/10 text-tint'], UPLOAD_ERROR: ['Uploadfout', 'bg-err/15 text-err'] };

export default function Home() {
  const nav = useNavigate();
  const tz = useTz();
  const { platforms } = useConfig();
  const [platform, setPlatform] = useState(() => readPlatform(platforms.map((p) => p.id)));
  const uploads = platforms.find((p) => p.id === platform)?.uploads ?? false;
  const [value, setValue] = useState('');
  const refresh = useRef(false);
  // Open requests are bol's: only fetched while a platform that uploads is selected.
  const { data: list, error, loading, reload } = useLoad((s) => {
    if (!uploads) return Promise.resolve([]);
    const r = refresh.current; refresh.current = false; // only the button's load asks bol for fresh data
    return getRequests(r, s);
  }, [uploads]);
  useEffect(() => syncThemeColor(true), [platform]);
  const choose = (p: typeof platform) => { savePlatform(p); applyPlatform(p); setPlatform(p); };
  const load = (r: boolean) => { refresh.current = r; reload(); };

  const id = normalizeOrderId(value);
  const hint = list && !loading && !error ? waitingHint(list.length) : '';
  return (
    <>
      <Hero>
        <h1 className="text-[32px] font-bold tracking-tight md:text-[40px]">Bolwerken</h1>
        <h2 className="eyebrow text-white">Factuur genereren</h2>
        {hint && <p className="opacity-75">{hint}</p>}
        {platforms.length > 1 && (
          <div className="mt-4">
            <Segmented label="Platform" options={PLATFORMS.filter((p) => platforms.some((e) => e.id === p.id)).map((p) => [p.id, p.label])}
              value={platform} onChange={choose} track="border border-white/30 bg-white/15" thumb="bg-white" selected="text-hero-1" />
          </div>
        )}
        {platform !== 'vinted' && <form className="mt-4 flex items-center gap-2 rounded-full border border-white/30 bg-white/15 p-1.5 focus-within:ring-2 focus-within:ring-white/70" onSubmit={(e) => { e.preventDefault(); if (id) nav(orderPath(platform, id), { viewTransition: true }); }}>
          <label htmlFor="order" className="sr-only">Bestelnummer</label>
          <input id="order" inputMode="text" autoCapitalize="characters" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)}
            className="min-h-[44px] min-w-0 flex-1 bg-transparent px-3 text-white placeholder:text-white/75 focus:outline-none" placeholder={PLATFORMS.find((p) => p.id === platform)!.placeholder} />
          <button className="min-h-[44px] rounded-full bg-white px-5 font-semibold text-hero-1 disabled:opacity-60" disabled={!id}>Open</button>
        </form>}
      </Hero>

      <div className="relative -mt-6 min-h-6 rounded-t-[28px] bg-bg">
        {platform === 'vinted' && <VintedForm />}
        {uploads && <section className="page space-y-3 pt-5">
          <div className="flex items-center justify-between">
            <h2 className="eyebrow">Open factuurverzoeken</h2>
            <button className="grid h-11 w-11 place-items-center rounded-full text-tint disabled:opacity-50" aria-label="Vernieuwen" onClick={() => load(true)} disabled={loading}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" /></svg>
            </button>
          </div>
          {loading && <p aria-live="polite" className="text-muted"><Bol>bol is druk, even geduld…</Bol></p>}
          {error && <p role="alert" className="text-err"><Bol>{error}</Bol> <button className="underline" onClick={() => load(false)}>Opnieuw</button></p>}
          {!loading && !error && list?.length === 0 && <p className="text-muted">Geen open verzoeken.</p>}
          {!!list?.length && (
            <div className="group">
              {list.map((r) => {
                const [label, cls] = STATUS[r.status] ?? [r.status, 'bg-muted/15 text-muted'];
                return (
                  <Link key={r.orderId} to={orderPath('bol', r.orderId)} viewTransition className="row justify-between">
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold tabular-nums">{r.orderId}</span>
                      <span className="block text-sm text-muted">{r.invoiceNumber ? `Factuur ${r.invoiceNumber}` : r.requestedAt && formatDate(r.requestedAt, tz)}</span>
                    </span>
                    <span className={`chip ${cls}`}>{label}</span>
                    <svg width="8" height="14" viewBox="0 0 8 14" className="text-muted" aria-hidden="true"><path d="m1 1 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </Link>
                );
              })}
            </div>
          )}
        </section>}
      </div>
    </>
  );
}
