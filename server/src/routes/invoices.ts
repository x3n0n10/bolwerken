import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import { findInvoiceByNumber, listInvoices, listUploads } from '../db.ts';
import { confirmInvoice, invoiceFileName, previewPdf, type InvoiceDeps } from '../invoices.ts';
import type { Cents } from '../money.ts';

// Missing/null -> null; integer 0..100000 -> value; anything else -> undefined (400).
const parseShipping = (body: unknown): Cents | null | undefined => {
  const v = (body as { shippingCost?: unknown } | undefined)?.shippingCost ?? null;
  return v === null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100000) ? (v as Cents | null) : undefined;
};

export function invoicesRouter(deps: InvoiceDeps): Router {
  const { db, config } = deps;
  const r = Router();

  r.post('/snapshots/:id/preview', async (req, res) => {
    const ship = parseShipping(req.body);
    if (ship === undefined) { res.status(400).json({ error: 'Ongeldige verzendkosten' }); return; }
    res.type('application/pdf').set('Cache-Control', 'no-store').send(await previewPdf(deps, req.params.id, ship));
  });

  r.post('/snapshots/:id/confirm', async (req, res) => {
    const ship = parseShipping(req.body);
    if (ship === undefined) { res.status(400).json({ error: 'Ongeldige verzendkosten' }); return; }
    res.json(await confirmInvoice(deps, req.params.id, ship));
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
    const pdf = await readFile(join(config.invoicesDir, name)).catch(() => null);
    if (!pdf) { res.status(404).json({ error: 'Factuur niet gevonden' }); return; }
    res.type('application/pdf')
      .set('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${name}"`)
      .send(pdf);
  });
  return r;
}
