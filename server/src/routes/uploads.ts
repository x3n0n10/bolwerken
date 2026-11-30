import { Router } from 'express';
import { listUploads } from '../db.ts';
import { startUpload, type UploadDeps } from '../uploads.ts';

export function uploadsRouter(deps: UploadDeps): Router {
  const r = Router();

  r.post('/invoices/:number/upload', async (req, res) => {
    const id = await startUpload(deps, req.params.number);
    res.status(202).json({ uploads: listUploads(deps.db, id) });
  });
  return r;
}
