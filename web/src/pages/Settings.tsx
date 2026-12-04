import { lazy, Suspense, useEffect, useState, type ChangeEvent, type ReactNode } from 'react';
import { deleteLogo, errorText, getSettings, numberExample, samplePreview, saveSettings, uploadFont, uploadLogo, type SettingsView } from '../api.ts';
import { useLoad } from '../useLoad.ts';
import { useConfig, useTz } from '../tz.ts';
import type { PlatformId } from '../../../server/src/orders.ts';
import { formatDate } from '../../../server/src/format.ts';
import type { Settings, TEXT_KEYS } from '../../../server/src/db.ts';
import { Bol } from '../components/Bol.tsx';
import { readTheme, saveTheme, syncThemeColor, THEMES } from '../appearance.ts';
const PdfView = lazy(() => import('../components/PdfView.tsx'));

const Field = ({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) => (
  <label className="block space-y-1"><span className="font-medium">{label}</span>{children}{hint && <span className="block text-sm text-muted"><Bol>{hint}</Bol></span>}</label>
);
// Applies at once and is saved on this device only; not part of the invoice settings.
function Appearance() {
  const [theme, setTheme] = useState(readTheme);
  return (
    <Section title="Weergave">
      <div role="group" aria-label="Weergave" className="flex rounded-full bg-bg p-1">
        {THEMES.map(([t, label]) => (
          <button key={t} type="button" aria-pressed={theme === t} onClick={() => { saveTheme(t); syncThemeColor(false); setTheme(t); }}
            className={`min-h-[44px] flex-1 rounded-full text-sm font-semibold ${theme === t ? 'bg-tint text-on-tint' : 'text-muted'}`}>{label}</button>
        ))}
      </div>
    </Section>
  );
}
const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section><h2 className="eyebrow mb-1 px-4">{title}</h2><div className="group space-y-3 p-4">{children}</div></section>
);

const FILE = 'block max-w-full text-sm text-muted file:mr-3 file:min-h-[44px] file:rounded-full file:border-0 file:bg-tint/10 file:px-4 file:font-medium file:text-tint';
type Text = (typeof TEXT_KEYS)[number];
const COMPANY: [Text, string, boolean][] = [['companyName', 'Bedrijfsnaam', true], ['street', 'Straat en huisnummer', true], ['postalCode', 'Postcode', true],
  ['city', 'Plaats', true], ['kvk', 'KVK-nummer', true], ['btw', 'BTW-nummer', true], ['iban', 'IBAN', false], ['email', 'E-mail', false]];
const PLATFORM_LABEL: Record<PlatformId, string> = { bol: 'bol', woo: 'WooCommerce' };
const TEXTS: [Text, string][] = [['headerText', 'Tekst boven artikelen'], ['thankYouText', 'Bedankt-tekst'],
  ['closingText', 'Afsluiting'], ['signatureName', 'Ondertekening'], ['footerText', 'Voettekst']];

// Live example of a number format, refetched (debounced) only when that format changes.
function NumberExample({ format }: { format: string }) {
  const [example, setExample] = useState<{ formatted?: string; error?: string }>({});
  useEffect(() => {
    let stale = false;
    const t = setTimeout(() => numberExample(format).then((r) => !stale && setExample(r), (e) => !stale && setExample({ error: errorText(e) })), 300);
    return () => { stale = true; clearTimeout(t); };
  }, [format]);
  return <p aria-live="polite">Voorbeeld (100e bestelling): {example.error ? <span className="text-err"><Bol>{example.error}</Bol></span> : <strong>{example.formatted}</strong>}</p>;
}

function Form({ view }: { view: SettingsView }) {
  const [s, setS] = useState(view.settings);
  const [fonts, setFonts] = useState(view.fonts);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const tz = useTz();
  const platforms = useConfig().platforms.map((p) => p.id);
  const { coverageStart, offsetYear } = view.numbering.bol;
  const [ordersBefore, setOrdersBefore] = useState(view.numbering.bol.offset?.toString() ?? '');
  const [busy, setBusy] = useState(false);
  const [pdf, setPdf] = useState<Blob | null>(null);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => { setS((p) => ({ ...p, [k]: v })); setMsg(null); };

  const setPlatform = (id: PlatformId, k: 'numberFormat' | 'paymentLine', v: string) => set('platforms', { ...s.platforms, [id]: { ...s.platforms[id], [k]: v } });


  const { logoFile: _l, customFontFile: _c, ...writable } = s;
  const lines = s.extraLines.filter((l) => l.trim());
  const body = () => ({ ...writable, extraLines: lines });
  const saveBody = () => ({ ...body(), ...(offsetYear !== null && ordersBefore.trim() !== '' && { ordersBefore: Number(ordersBefore), offsetYear, platform: 'bol' as const }) });
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(null); try { await f(); } catch (e) { setMsg({ ok: false, text: errorText(e) }); } finally { setBusy(false); } };

  // Uploads and removal apply at once on the server; only pick up the file-related fields so unsaved edits survive.
  const files = async (action: () => Promise<unknown>, text: string, font = false) => {
    await action();
    const v = await getSettings();
    setS((p) => ({ ...p, logoFile: v.settings.logoFile, customFontFile: v.settings.customFontFile, ...(font && { font: v.settings.font }) }));
    setFonts(v.fonts);
    setMsg({ ok: true, text });
  };

  const pick = (upload: (f: File) => Promise<unknown>, text: string, font = false) => (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (f) run(() => files(() => upload(f), text, font));
  };
  const tooManyLines = lines.length > 6;
  const save = () => run(async () => {
    const v = await saveSettings(saveBody());
    setS(v.settings); setOrdersBefore(v.numbering.bol.offset?.toString() ?? ''); setMsg({ ok: true, text: 'Opgeslagen' });
  });

  return (
    <form className="space-y-4 pb-24 md:pb-0" onSubmit={(e) => { e.preventDefault(); if (!tooManyLines) save(); }}>
      <h1 className="title">Instellingen</h1>
      <Appearance />
      <p className="note-info">Wijzigingen gelden alleen voor nieuwe facturen. Bestaande facturen blijven ongewijzigd.</p>

      <Section title="Bedrijf">
        {COMPANY.map(([k, label, req]) => (
          <Field key={k} label={req ? `${label} (verplicht)` : label}>
            <input className="field" required={req} value={s[k]} onChange={(e) => set(k, e.target.value)} />
          </Field>
        ))}
        <Field label="Extra regels onder bedrijfsgegevens" hint="Maximaal 6 regels, bijvoorbeeld telefoonnummer of website.">
          <textarea className="field rounded-card py-2" rows={3} value={s.extraLines.join('\n')} onChange={(e) => set('extraLines', e.target.value.split('\n'))} />
          {tooManyLines && <span role="alert" className="block text-sm text-err">Maximaal 6 regels.</span>}
        </Field>
      </Section>

      <Section title="Logo">
        <p className="text-muted">{s.logoFile ? 'Er is een logo ingesteld.' : 'Nog geen logo.'} PNG, JPEG of SVG, maximaal 1 MB.</p>
        <input type="file" className={FILE} aria-label="Logo kiezen" accept="image/png,image/jpeg,image/svg+xml" disabled={busy}
          onChange={pick(uploadLogo, 'Logo geüpload')} />
        {s.logoFile && <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => run(() => files(deleteLogo, 'Logo verwijderd'))}>Logo verwijderen</button>}
      </Section>

      <Section title="Lettertype">
        <Field label="Lettertype">
          <select className="field" value={s.font} onChange={(e) => set('font', e.target.value)}>
            {fonts.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            {s.customFontFile && <option value="custom">Eigen lettertype</option>}
          </select>
        </Field>
        <Field label="Eigen lettertype uploaden" hint="TTF, OTF of WOFF2, maximaal 2 MB.">
          <input type="file" className={FILE} accept=".ttf,.otf,.woff2" disabled={busy}
            onChange={pick(uploadFont, 'Lettertype geüpload', true)} />
        </Field>
      </Section>

      <Section title="Kleur">
        <Field label="Accentkleur"><input type="color" className="h-11 w-20 rounded border border-sep bg-bg" value={s.accentColor} onChange={(e) => set('accentColor', e.target.value)} /></Field>
      </Section>

      <Section title="Teksten">
        {TEXTS.map(([k, label]) => <Field key={k} label={label}><input className="field" value={s[k]} onChange={(e) => set(k, e.target.value)} /></Field>)}
      </Section>

      <Section title="Factuurnummer">
        {platforms.map((id) => (
          <div key={id} className="space-y-3">
            {platforms.length > 1 && <h3 className="font-semibold"><Bol>{PLATFORM_LABEL[id]}</Bol></h3>}
            <Field label="Formaat" hint="Gebruik {YYYY} voor het jaar, {YY} voor twee cijfers en {NUMBER:4} voor het volgnummer met 4 cijfers.">
              <input className="field" placeholder="{YYYY} {YY} {NUMBER:4}" value={s.platforms[id].numberFormat} onChange={(e) => setPlatform(id, 'numberFormat', e.target.value)} />
            </Field>
            {id === 'bol' && (coverageStart === null ? <p className="text-muted"><Bol>De app haalt de bestellingen nog op bij bol.</Bol></p> : offsetYear !== null && (
              <Field label={`Bestellingen in ${offsetYear} geplaatst vóór ${formatDate(coverageStart, tz)}`} hint="Zie het bol-dashboard.">
                <input className="field" type="number" inputMode="numeric" min={0} step={1} value={ordersBefore} onChange={(e) => { setOrdersBefore(e.target.value); setMsg(null); }} />
              </Field>
            ))}
            <NumberExample format={s.platforms[id].numberFormat} />
            <Field label="Betaalregel">
              <input className="field" value={s.platforms[id].paymentLine} onChange={(e) => setPlatform(id, 'paymentLine', e.target.value)} />
            </Field>
          </div>
        ))}
      </Section>

      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-ok' : 'text-err'}><Bol>{msg.text}</Bol></p>}
      <div className="max-md:glass fixed inset-x-[14px] bottom-[var(--tabbar-space)] z-10 flex gap-2 rounded-full p-2 [&>button]:max-md:flex-1 md:static md:p-0">
        <button type="button" className="btn-secondary" disabled={busy || tooManyLines} onClick={() => run(async () => setPdf(await samplePreview(body())))}>Voorbeeld bekijken</button>
        <button type="submit" className="btn-primary" disabled={busy}>Opslaan</button>
      </div>
      {pdf && <Suspense fallback={<p className="text-muted">Laden…</p>}><PdfView data={pdf} /></Suspense>}
    </form>
  );
}

export default function SettingsPage() {
  const { data, error, reload } = useLoad(() => getSettings(), []);
  if (error) return <p role="alert" className="text-err">{error} <button className="underline" onClick={reload}>Opnieuw</button></p>;
  return data ? <Form view={data} /> : <p className="text-muted">Laden…</p>;
}
