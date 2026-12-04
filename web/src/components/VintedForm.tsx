import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorText, postVintedOrder } from '../api.ts';
import { orderPath } from '../nav.ts';
import { useTz } from '../tz.ts';
import { Field } from './Field.tsx';
import { localDate } from '../../../server/src/format.ts';
import { parseEuro } from '../../../server/src/money.ts';

type Line = { title: string; quantity: string; price: string };
const emptyLine = (): Line => ({ title: '', quantity: '1', price: '' });

// Vinted has no API: the order is typed in, saved on the server, then opened like any other order.
export function VintedForm() {
  const nav = useNavigate();
  const tz = useTz();
  const [f, setF] = useState(() => ({ orderId: '', orderDate: localDate(new Date().toISOString(), tz), name: '', street: '', postalCode: '', city: '', countryCode: 'NL', shipping: '', paymentMethod: '' }));
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const setLine = (i: number, k: keyof Line, v: string) => setLines(lines.map((l, n) => (n === i ? { ...l, [k]: v } : l)));

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    const items = lines.map((l) => ({ title: l.title, quantity: Number(l.quantity), totalPrice: parseEuro(l.price) }));
    const shipping = f.shipping.trim() ? parseEuro(f.shipping) : 0;
    if (items.some((i) => i.totalPrice === null) || shipping === null) { setError('Vul prijzen in als bedrag, bijvoorbeeld 12,50'); return; }
    setError(''); setBusy(true);
    try {
      const { orderId } = await postVintedOrder({ orderId: f.orderId, orderDate: f.orderDate, customer: { name: f.name, street: f.street, postalCode: f.postalCode, city: f.city, countryCode: f.countryCode.trim().toUpperCase() },
        items: items as { title: string; quantity: number; totalPrice: number }[], shipping, paymentMethod: f.paymentMethod });
      nav(orderPath('vinted', orderId), { viewTransition: true });
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  return (
    <form className="page space-y-4 pt-5" onSubmit={submit}>
      <div className="group space-y-3 p-4">
        <Field label="Bestelnummer Vinted"><input className="field" required inputMode="numeric" autoComplete="off" value={f.orderId} onChange={set('orderId')} /></Field>
        <Field label="Besteldatum"><input className="field appearance-none text-left" type="date" required value={f.orderDate} onChange={set('orderDate')} /></Field>
        <Field label="Naam"><input className="field" required autoComplete="off" value={f.name} onChange={set('name')} /></Field>
        <Field label="Straat en huisnummer"><input className="field" required autoComplete="off" value={f.street} onChange={set('street')} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Postcode"><input className="field" required autoComplete="off" value={f.postalCode} onChange={set('postalCode')} /></Field>
          <Field label="Plaats"><input className="field" required autoComplete="off" value={f.city} onChange={set('city')} /></Field>
        </div>
        <Field label="Land (code)"><input className="field" required maxLength={2} autoCapitalize="characters" autoComplete="off" value={f.countryCode} onChange={set('countryCode')} /></Field>
      </div>
      <div className="group space-y-4 p-4">
        <h2 className="eyebrow">Artikelen</h2>
        {lines.map((l, i) => (
          <div key={i} className="space-y-2">
            <Field label={`Omschrijving ${i + 1}`}><input className="field" required value={l.title} onChange={(e) => setLine(i, 'title', e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Aantal"><input className="field" required type="number" min={1} step={1} value={l.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} /></Field>
              <Field label="Totaalprijs (€)"><input className="field" required inputMode="decimal" placeholder="12,50" value={l.price} onChange={(e) => setLine(i, 'price', e.target.value)} /></Field>
            </div>
            {lines.length > 1 && <button type="button" className="text-sm font-medium text-err" aria-label={`Artikel ${i + 1} verwijderen`} onClick={() => setLines(lines.filter((_, n) => n !== i))}>Verwijder artikel</button>}
          </div>
        ))}
        <button type="button" className="btn-secondary" onClick={() => setLines([...lines, emptyLine()])}>Artikel toevoegen</button>
      </div>
      <div className="group space-y-3 p-4">
        <Field label="Verzendkosten (€)"><input className="field" inputMode="decimal" placeholder="0,00" value={f.shipping} onChange={set('shipping')} /></Field>
        <Field label="Betaalmethode (optioneel)"><input className="field" value={f.paymentMethod} onChange={set('paymentMethod')} /></Field>
      </div>
      {error && <p role="alert" className="text-err">{error}</p>}
      <button className="btn-primary w-full" disabled={busy}>Naar voorbeeld</button>
    </form>
  );
}
