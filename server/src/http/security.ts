import type { Request, RequestHandler } from 'express';

const CSP = "default-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'self' blob:; " +
  "style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'self'";

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.set({ 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' });
  next();
};

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

const sameOrigin = (req: Request) => {
  try {
    return new URL(req.get('origin') ?? '').host === req.host; // req.host honours X-Forwarded-Host under trust proxy
  } catch {
    return false;
  }
};

export const csrfGuard: RequestHandler = (req, res, next) => {
  if (SAFE.has(req.method)) return next();
  const site = req.get('sec-fetch-site');
  if (site ? site === 'same-origin' : sameOrigin(req)) return next();
  res.status(403).json({ error: 'forbidden' });
};
