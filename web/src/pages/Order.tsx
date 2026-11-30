import { Link, useNavigate, useParams } from 'react-router-dom';
import { getOrder } from '../api.ts';
import { useTz } from '../tz.ts';
import { useLoad } from '../useLoad.ts';
import { invoiceableItems, shipDates } from '../../../server/src/bol/api.ts';
import { formatDate, formatEuro } from '../../../server/src/format.ts';
import { DISCOUNT_LABEL, invoiceTotals, isDiscounted, shownUnitPrice } from '../../../server/src/money.ts';
import { Bol } from '../components/Bol.tsx';

export default function Order() {
  const { orderId = '' } = useParams();
  const nav = useNavigate();
  const tz = useTz();
  const { data: view, error, reload } = useLoad((s) => getOrder(orderId, s), [orderId]);

  if (error) return <p role="alert" className="text-red-700"><Bol>{error}</Bol> <button className="btn-secondary ml-2" onClick={reload}>Opnieuw</button></p>;
  if (!view) return <p className="text-slate-600"><Bol>bol is druk, even geduld…</Bol></p>;

  const { order, existingInvoice, unshippedCount, snapshotId } = view;
  const c = order.customer;
  const shipped = invoiceableItems(order);
  const dates = shipDates(shipped);
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Bestelling {order.orderId}</h1>

      {existingInvoice && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          Voor deze bestelling bestaat al factuur{' '}
          <Link className="font-medium text-blue-700 underline" to={`/factuur/${encodeURIComponent(existingInvoice)}`}>{existingInvoice}</Link>.
        </div>
      )}
      {unshippedCount > 0 && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          {shipped.length === 0 ? 'Er is nog niets verzonden; een factuur kan pas na verzending.'
            : `${unshippedCount} ${unshippedCount === 1 ? 'artikel' : 'artikelen'} nog niet verzonden; die komen niet op de factuur.`}
        </div>
      )}

      <section className="card">
        <address className="not-italic">
          {c.company && <div className="font-medium">{c.company}</div>}
          <div className={c.company ? '' : 'font-medium'}>{c.name}</div>
          <div>{c.street}</div>
          <div>{c.postalCode} {c.city}, {c.countryCode}</div>
          {c.vatNumber && <div className="text-slate-600">BTW {c.vatNumber}</div>}
        </address>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 text-sm text-slate-600">
          <dt>Besteld</dt><dd>{formatDate(order.orderDate, tz)}</dd>
          {c.orderReference && <><dt>Referentie klant</dt><dd>{c.orderReference}</dd></>}
          {dates.length > 0 && <><dt>Verzonden</dt><dd>{dates.map((d) => formatDate(d, tz)).join(', ')}</dd></>}
        </dl>
      </section>

      <ul className="space-y-2">
        {order.items.map((i) => {
          const cancelled = i.quantityCancelled >= i.quantity;
          const thumb = order.thumbnails[i.ean];
          return (
            <li key={i.orderItemId} className={`card flex items-center gap-3 ${cancelled ? 'opacity-50' : ''}`}>
              {thumb ? <img src={thumb} alt="" className="h-14 w-14 shrink-0 rounded object-contain" /> : <div className="h-14 w-14 shrink-0 rounded bg-slate-100" />}
              <div className="min-w-0 flex-1">
                <div className={`break-words ${cancelled ? 'line-through' : ''}`}>{i.title}</div>
                <div className="text-sm text-slate-600">EAN {i.ean}</div>
                <div className="text-sm text-slate-600">
                  {i.quantity} × {formatEuro(shownUnitPrice(i))}{isDiscounted(i) && ` ${DISCOUNT_LABEL}`}
                  {cancelled ? ' · geannuleerd' : <>{i.quantityCancelled > 0 && ` · ${i.quantityCancelled} geannuleerd`}{i.quantityShipped < i.quantity && ` · ${i.quantityShipped} van ${i.quantity} verzonden`}</>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <p className="flex justify-between font-semibold">
        <span>Totaal (verzonden artikelen)</span>
        <span>{formatEuro(invoiceTotals(shipped).total)}</span>
      </p>

      {!existingInvoice && shipped.length > 0 && (
        <button className="btn-primary w-full sm:w-auto" onClick={() => nav(`/bestelling/${encodeURIComponent(orderId)}/voorbeeld?s=${encodeURIComponent(snapshotId)}`)}>
          Factuur maken
        </button>
      )}
    </div>
  );
}
