import { Link, useNavigate, useParams } from 'react-router-dom';
import { invoicePath, previewPath } from '../nav.ts';
import { getOrder } from '../api.ts';
import { useTz } from '../tz.ts';
import { useLoad } from '../useLoad.ts';
import { invoiceableItems, shipDates, type PlatformId } from '../../../server/src/orders.ts';
import { usePlatformTheme } from '../platforms.ts';
import { formatDate, formatEuro } from '../../../server/src/format.ts';
import { DISCOUNT_LABEL, invoiceTotals, isDiscounted, shownUnitPrice } from '../../../server/src/money.ts';
import { Bol } from '../components/Bol.tsx';

export default function Order() {
  const { platform = 'bol', orderId = '' } = useParams<{ platform: PlatformId; orderId: string }>();
  usePlatformTheme(platform);
  const nav = useNavigate();
  const tz = useTz();
  const { data: view, error, reload } = useLoad((s) => getOrder(platform, orderId, s), [platform, orderId]);

  if (error) return <p role="alert" className="text-err"><Bol>{error}</Bol> <button className="btn-secondary ml-2" onClick={reload}>Opnieuw</button></p>;
  if (!view) return <p className="text-muted">{platform === 'bol' ? <Bol>bol is druk, even geduld…</Bol> : 'Laden…'}</p>;

  const { order, labels, existingInvoice, unshippedCount, snapshotId } = view;
  const c = order.customer;
  const shipped = invoiceableItems(order);
  const dates = shipDates(shipped);
  const total = formatEuro(invoiceTotals(shipped, order.charges).total);
  return (
    <div className="space-y-5">
      <h1 className="title tabular-nums">Bestelling {order.orderId}</h1>

      {existingInvoice && (
        <div className="note-warn">
          Voor deze bestelling bestaat al een factuur:{' '}
          <Link className="font-medium text-tint underline" to={invoicePath(existingInvoice)} viewTransition>{existingInvoice}</Link>.
        </div>
      )}
      {unshippedCount > 0 && (
        <div role="alert" className="note-warn">
          {shipped.length === 0 ? 'Er is nog niets verzonden; factuur aanmaken kan pas na verzending.'
            : `${unshippedCount} ${unshippedCount === 1 ? 'artikel' : 'artikelen'} nog niet verzonden; die komen niet op de factuur.`}
        </div>
      )}

      <div className="space-y-5 md:grid md:grid-cols-[1.5fr_1fr] md:items-start md:gap-6 md:space-y-0">
        <div className="group">
          <div className="row py-3">
            <address className="not-italic">
              {c.company && <div className="font-medium">{c.company}</div>}
              <div className={c.company ? '' : 'font-medium'}>{c.name}</div>
              <div>{c.street}</div>
              <div>{c.postalCode} {c.city}, {c.countryCode}</div>
              {c.vatNumber && <div className="text-muted">BTW {c.vatNumber}</div>}
            </address>
          </div>
          {order.items.map((i) => {
            const cancelled = i.quantityCancelled >= i.quantity;
            const thumb = order.thumbnails[i.orderItemId];
            return (
              <div key={i.orderItemId} className={`row py-3 ${cancelled ? 'opacity-50' : ''}`}>
                {thumb ? <img src={thumb} alt="" className="h-[50px] w-[50px] shrink-0 rounded-xl object-contain" /> : <div className="h-[50px] w-[50px] shrink-0 rounded-xl bg-sep/60" />}
                <div className="min-w-0 flex-1">
                  <div className={`break-words ${cancelled ? 'line-through' : ''}`}>{i.title}</div>
                  <div className="text-sm text-muted">{labels.code} {i.code}</div>
                  <div className="text-sm text-muted">
                    {i.quantity} × {formatEuro(shownUnitPrice(i))}{isDiscounted(i) && ` ${DISCOUNT_LABEL}`}
                    {cancelled ? ' · geannuleerd' : <>{i.quantityCancelled > 0 && ` · ${i.quantityCancelled} geannuleerd`}{i.quantityShipped < i.quantity && ` · ${i.quantityShipped} van ${i.quantity} verzonden`}</>}
                  </div>
                </div>
              </div>
            );
          })}
          {order.charges.map((c) => (
            <div key={c.label} className="row justify-between py-3">
              <span className="min-w-0 flex-1 break-words">{c.label}</span>
              <span className="tabular-nums">{formatEuro(c.amount)}</span>
            </div>
          ))}
        </div>

        <aside className="card space-y-4 md:sticky md:top-[88px]">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Besteld</dt><dd>{formatDate(order.orderDate, tz)}</dd>
            {c.orderReference && <><dt className="text-muted">Referentie klant</dt><dd>{c.orderReference}</dd></>}
            {dates.length > 0 && <><dt className="text-muted">Verzonden</dt><dd>{dates.map((d) => formatDate(d, tz)).join(', ')}</dd></>}
          </dl>
          <p className="flex justify-between font-semibold">
            <span>Totaal (verzonden artikelen)</span>
            <span className="tabular-nums">{total}</span>
          </p>
          {!existingInvoice && shipped.length > 0 && (
            <button className="btn-primary w-full" onClick={() => nav(previewPath(platform, orderId, snapshotId), { viewTransition: true })}>
              Factuur maken
            </button>
          )}
        </aside>
      </div>
    </div>
  );
}
