import type { ErrorRequestHandler } from 'express';
import { BolError, BolNotFoundError, isBolClientError, ReadOnlyError } from '../bol/client.ts';
import { AlreadyInvoicedError, InvoiceFileExistsError, InvoiceNotFoundError, InvoiceNumberChangedError, InvoiceNumberTakenError, NoInvoiceRequestError, NoShipmentsError, NothingToInvoiceError, PdfTooLargeError, SettingsIncompleteError, SnapshotExpiredError } from '../invoices.ts';
import { IndexNotReadyError, OffsetMissingError, OrderTooOldError } from '../orderIndex.ts';
import { PlatformDisabledError } from '../platforms.ts';
import { VintedNotFoundError } from '../vinted/platform.ts';
import { WooError } from '../woo/client.ts';

// Maps domain errors to Dutch JSON; mounted after the routes in app.ts.
export const apiErrorHandler: ErrorRequestHandler = (e, _req, res, _next) => {
  const send = (status: number, error: string, extra: object = {}) => res.status(status).json({ error, ...extra });
  if (e instanceof InvoiceNotFoundError) return send(404, 'Factuur niet gevonden');
  if (e instanceof PlatformDisabledError) return send(404, 'Onbekend platform');
  if (e instanceof NoShipmentsError) return send(409, 'Deze bestelling heeft nog geen zending bij bol');
  if (e instanceof NoInvoiceRequestError) return send(409, 'Er is geen open factuurverzoek van bol voor deze bestelling');
  if (e instanceof PdfTooLargeError) return send(422, 'De factuur is groter dan 2 MB en kan niet naar bol');
  if (e instanceof ReadOnlyError) return send(403, 'Alleen-lezen modus: uploaden staat uit');
  if (e instanceof BolNotFoundError) return send(404, 'Bestelling niet gevonden of ouder dan 3 maanden');
  // 4xx: bol's own (already cleaned) reason helps the user; 5xx/network: generic
  if (e instanceof BolError) return send(502, isBolClientError(e) ? e.message : 'bol is niet bereikbaar of gaf een fout');
  if (e instanceof VintedNotFoundError) return send(404, 'Deze Vinted-bestelling is niet gevonden');
  if (e instanceof WooError) return send(e.status, e.message);
  if (e instanceof SnapshotExpiredError) return send(410, 'Deze bestelling is verlopen, laad hem opnieuw');
  if (e instanceof AlreadyInvoicedError) return send(409, 'Deze bestelling heeft al een factuur', { invoiceNumber: e.invoiceNumber });
  if (e instanceof InvoiceFileExistsError) return send(409, 'Er staat al een PDF met dit factuurnummer in de map met facturen; pas het nummerformaat aan bij Instellingen');
  if (e instanceof InvoiceNumberTakenError) return send(409, 'Dit factuurnummer is al gebruikt; controleer het aantal bestellingen of het nummerformaat bij Instellingen');
  if (e instanceof InvoiceNumberChangedError) return send(409, 'Het factuurnummer is veranderd; bekijk het voorbeeld opnieuw', { numberChanged: true });
  if (e instanceof IndexNotReadyError) return send(503, 'De bestellingen worden nog opgehaald, probeer het zo opnieuw');
  if (e instanceof OrderTooOldError) return send(409, 'Deze bestelling is van vóór de periode die de app kent; het nummer kan niet bepaald worden');
  if (e instanceof OffsetMissingError) return send(409, `Vul bij Instellingen in hoeveel bestellingen er in ${e.year} waren vóór de app begon te tellen`);
  if (e instanceof NothingToInvoiceError) return send(422, e.platform === 'woo' ? 'Er valt niets te factureren: alles is terugbetaald' : 'Er is nog niets verzonden om te factureren');
  if (e instanceof SettingsIncompleteError) return send(422, 'Vul eerst je bedrijfsgegevens in (naam, adres, KVK, BTW) bij Instellingen');
  if (e?.type === 'entity.too.large') return send(413, 'Het bestand of verzoek is te groot');
  if (e?.type === 'entity.parse.failed') return send(400, 'Ongeldig verzoek');
  console.error('api error:', e instanceof Error ? e.message : String(e));
  send(500, 'Er ging iets mis');
};
