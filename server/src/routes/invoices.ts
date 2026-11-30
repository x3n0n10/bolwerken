import { Router } from 'express';
import { findInvoiceByNumber, listInvoices, listUploads } from '../db.ts';
import { confirmInvoice, invoiceFileName, previewPdf, readInvoicePdf, type InvoiceDeps } from '../invoices.ts';

export function invoicesRouter(deps: InvoiceDeps): Router {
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
  r.get('/invoices/:number', (req, res) => {
    const inv = findInvoiceByNumber(db, req.params.number);
    if (!inv) { res.status(404).json({ error: 'Factuur niet gevonden' }); return; }
    res.json({ ...inv, uploads: listUploads(db, inv.id) });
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
