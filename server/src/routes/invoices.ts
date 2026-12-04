import { Router } from 'express';
import { aggregate, findInvoiceByNumber, listInvoices, listUploads } from '../db.ts';
import type { BolApi } from '../bol/api.ts';
import { hasUploads } from '../platforms.ts';
import { confirmInvoice, invoiceFileName, previewPdf, readInvoicePdf, type InvoiceDeps } from '../invoices.ts';

export function invoicesRouter(deps: InvoiceDeps & { api?: Pick<BolApi, 'listInvoiceRequests'> }): Router {
  const { db } = deps;
  const r = Router();

  r.post('/snapshots/:id/preview', async (req, res) => {
    res.type('application/pdf').set('Cache-Control', 'no-store').send(await previewPdf(deps, req.params.id));
  });

  r.post('/snapshots/:id/confirm', async (req, res) => {
    res.json(await confirmInvoice(deps, req.params.id));
  });

  r.get('/invoices', (_req, res) => { res.json(listInvoices(db)); });

  // Numbers may contain '/', so clients send them URL-encoded.
  r.get('/invoices/:number', async (req, res) => {
    const inv = findInvoiceByNumber(db, req.params.number);
    if (!inv) { res.status(404).json({ error: 'Factuur niet gevonden' }); return; }
    // Upload is offered only for orders with an open bol invoice request; bol being unreachable must not hide the invoice.
    const requests = deps.api && hasUploads(deps.platforms, inv.platform) ? await deps.api.listInvoiceRequests().catch(() => []) : [];
    const uploads = listUploads(db, inv.id);
    res.json({ ...inv, uploads, uploadStatus: aggregate(uploads), requested: requests.some((x) => x.orderId === inv.order_number) });
  });

  r.get('/invoices/:number/pdf', async (req, res) => {
    const inv = findInvoiceByNumber(db, req.params.number);
    if (!inv) { res.status(404).json({ error: 'Factuur niet gevonden' }); return; }
    const name = invoiceFileName(inv.invoice_number);
    const pdf = await readInvoicePdf(deps, inv.invoice_number);
    res.type('application/pdf')
      .set('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${name}"`)
      .send(pdf);
  });
  return r;
}
