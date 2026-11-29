import type { ErrorRequestHandler } from 'express';
import { BolError, BolNotFoundError, ReadOnlyError } from '../bol/client.ts';
import { AlreadyInvoicedError, InvoiceNotFoundError, NoShipmentsError, NothingToInvoiceError, PdfTooLargeError, SettingsIncompleteError, SnapshotExpiredError } from '../invoices.ts';

// Maps domain errors to Dutch JSON; mounted after the routes in app.ts.
export const apiErrorHandler: ErrorRequestHandler = (e, _req, res, _next) => {
  const send = (status: number, error: string, extra: object = {}) => res.status(status).json({ error, ...extra });
  if (e instanceof InvoiceNotFoundError) return send(404, 'Factuur niet gevonden');
  if (e instanceof NoShipmentsError) return send(409, 'Deze bestelling heeft nog geen zending bij bol');
  if (e instanceof PdfTooLargeError) return send(422, 'De factuur is groter dan 2 MB en kan niet naar bol');
  if (e instanceof ReadOnlyError) return send(403, 'Alleen-lezen modus: uploaden staat uit');
  if (e instanceof BolNotFoundError) return send(404, 'Bestelling niet gevonden of ouder dan 3 maanden');
  if (e instanceof BolError) return send(502, 'bol is niet bereikbaar of gaf een fout');
  if (e instanceof SnapshotExpiredError) return send(410, 'Deze bestelling is verlopen, laad hem opnieuw');
  if (e instanceof AlreadyInvoicedError) return send(409, 'Deze bestelling heeft al een factuur', { invoiceNumber: e.invoiceNumber });
  if (e instanceof NothingToInvoiceError) return send(422, 'Er is nog niets verzonden om te factureren');
  if (e instanceof SettingsIncompleteError) return send(422, 'Vul eerst je bedrijfsgegevens in (naam, adres, KVK, BTW) bij Instellingen');
  if (e?.type === 'entity.too.large') return send(413, 'Het bestand of verzoek is te groot');
  if (e?.type === 'entity.parse.failed') return send(400, 'Ongeldig verzoek');
  console.error('api error:', e instanceof Error ? e.message : String(e));
  send(500, 'Er ging iets mis');
};
