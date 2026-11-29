import { Router } from 'express';
import { findInvoiceByNumber, listUploads } from '../db.ts';
import { InvoiceNotFoundError } from '../invoices.ts';
import { refreshPolling, startUpload, type UploadDeps } from '../uploads.ts';

export function uploadsRouter(deps: UploadDeps): Router {
  const r = Router();

  r.post('/invoices/:number/upload', async (req, res) => {
    const id = await startUpload(deps, req.params.number);
    res.status(202).json({ uploads: listUploads(deps.db, id) });
  });

  r.post('/invoices/:number/upload/refresh', (req, res) => {
    const inv = findInvoiceByNumber(deps.db, req.params.number);
    if (!inv) throw new InvoiceNotFoundError();
    refreshPolling(deps, inv.id);
    res.status(202).json({ uploads: listUploads(deps.db, inv.id) });
  });
  return r;
}
