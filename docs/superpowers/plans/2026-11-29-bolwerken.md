# bolwerken Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A self-hosted web app that turns a bol.com order into a Dutch invoice PDF (preview → confirm → download / print / upload to bol), keeping only the PDFs and a minimal history.

**Architecture:** One Node process serves a JSON API and the built React app. Order data is fetched from the bol Retailer API v10 into a short-lived in-memory snapshot; a pure HTML template renders the invoice, and one long-lived headless Chromium prints it to PDF for both preview and the final file. SQLite (`node:sqlite`) holds invoices, upload status, counters and settings; PDFs live in a mounted folder.

**Tech Stack:** Node 26 (TypeScript run directly via Node's built-in type stripping, no server build step; `tsc --noEmit` for type checking), Express 5, `node:sqlite`, `playwright-core` (Chromium), `node:test`. Web: React 18, Vite, Tailwind 3, react-router-dom 6, `pdfjs-dist`. Fonts from `@fontsource/*` packages (bundled, offline).

**Spec:** `docs/superpowers/specs/2026-11-29-bolwerken-design.md`

## Global Constraints

- All money is integer cents. bol prices include VAT. VAT = `Math.round(total * 21 / 121)`, subtotal = total − VAT. Round only on totals.
- Invoice and UI language: Dutch. Dates on the invoice: `d-m-yyyy`. Money: `€ 1.234,56` (`Intl.NumberFormat('nl-NL', {style:'currency', currency:'EUR'})`).
- Timezone for invoice dates and the yearly counter: `TZ` env, default `Europe/Amsterdam`.
- Env vars: `BOL_CLIENT_ID`, `BOL_CLIENT_SECRET`, `READ_ONLY` (default `false`), `BOL_DEMO` (default `false`), `TZ`, `DATA_DIR` (default `/data`), `INVOICES_DIR` (default `/invoices`), `PORT` (default `3000`), `CHROMIUM_PATH` (optional `executablePath`).
- `READ_ONLY=true`: the bol client refuses every non-GET request (throws `ReadOnlyError`), enforced in the client.
- bol credentials and bearer tokens never appear in logs, errors, API responses or the DB.
- No order data in SQLite beyond `invoices` columns listed in Task 2. Snapshots are memory-only, TTL 30 minutes.
- Chromium render: one browser per process, a fresh context per render, `javaScriptEnabled: false`, every request aborted, all assets inlined as data URIs.
- Invoice number result chars: `[A-Za-z0-9_/-]`; filename replaces `/` with `-`.
- bol uploads: PDF ≤ 2 MB. Poll process status at 2, 4, 8, 16, 30, 30… s; give up after 5 minutes with status `processing`.
- No third-party network requests from the browser (CSP `default-src 'self'`).
- Nothing from the user's real setup (names, numbers, addresses, credentials, hostnames) in code, fixtures, docs or commits. Fixtures use invented data like "Voorbeeld BV", `example.com`.

## Review Focus

1. **Bad order-number input** — spaces, letters, unknown or >3-month-old order → Dutch message ("Bestelling niet gevonden of ouder dan 3 maanden"), HTTP 404, never a 500. Test in Task 9.
2. **Customer text with markup or odd characters** (`<script>`, `&`, `'s-Hertogenbosch`, `Müller`) → escaped and rendered literally. Test in Task 7.
3. **Large orders** — 40 items with long titles → multiple pages, header repeated, "Pagina X van Y", PDF ≤ 2 MB. Test in Task 6.
4. **bol hiccups** — 429 with `Retry-After`, 401 from an expired token mid-session, network error → retry/refresh as specified, clear error after. Test in Task 4.
5. **Stale tab** — confirm on a snapshot older than 30 minutes → HTTP 410, no number used, no file written. Test in Task 9.

---

## File Structure

```
server/
  package.json, tsconfig.json
  src/
    index.ts            start: config, db, browser, app.listen
    config.ts           env parsing → Config
    app.ts              createApp(deps): express app, headers, CSRF, routes, static
    http/security.ts    securityHeaders, csrfGuard
    db.ts               openDb, schema, settings get/set, invoice + upload queries
    money.ts            computeTotals, formatEuro
    numbering.ts        format/parse/scope/validate invoice numbers, nextNumber, wouldCollide
    bol/client.ts       BolClient: token, request, 429/401 handling, READ_ONLY
    bol/api.ts          getOrderSnapshotData, listInvoiceRequests, listShipmentIds,
                        getPrimaryImageUrl, uploadInvoice, getProcessStatus
    bol/types.ts        OrderData, OrderItem, Customer, InvoiceRequest
    render/browser.ts   Renderer: renderPdf, rasterize
    render/template.ts  renderInvoiceHtml
    render/fonts.ts     bundled font list + data URIs
    images.ts           thumbnail cache (EAN → PNG data URI)
    snapshots.ts        SnapshotStore (memory, TTL)
    invoices.ts         previewPdf, confirmInvoice
    uploads.ts          startUpload, poll loop
    routes/*.ts         orders, invoices, uploads, settings
  test/                 *.test.ts, fixtures/*.json
web/
  package.json, vite.config.ts, tailwind.config.js, index.html
  src/main.tsx, App.tsx, api.ts
  src/pages/Home.tsx, Order.tsx, Preview.tsx, Invoice.tsx, History.tsx, Settings.tsx
  src/components/PdfView.tsx
Dockerfile, docker-compose.example.yml, .github/workflows/ci.yml, release.yml, README.md
```

Shared types (defined in `server/src/bol/types.ts`, Task 5; the web imports them with `import type` from `../../server/src/...`, no copies):

```ts
type Cents = number;
interface Customer { company?: string; vatNumber?: string; name: string;
  street: string; postalCode: string; city: string; countryCode: string }
interface OrderItem { orderItemId: string; ean: string; title: string; unitPrice: Cents;
  quantity: number; quantityShipped: number; quantityCancelled: number; shipDate?: string /* YYYY-MM-DD */ }
interface OrderData { orderId: string; orderDate: string; customer: Customer;
  items: OrderItem[]; shippingCost: Cents | null; shipmentIds: string[] }
interface Snapshot extends OrderData { id: string; createdAt: number;
  thumbnails: Record<string /* ean */, string /* data URI */> }
```

---

### Task 1: Server scaffold, config, security middleware, healthz

**Files:**
- Create: `server/package.json`, `server/tsconfig.json`, `server/src/config.ts`, `server/src/http/security.ts`, `server/src/app.ts`, `server/src/index.ts`, `.gitignore`
- Test: `server/test/config.test.ts`, `server/test/security.test.ts`

**Interfaces:**
- Produces: `loadConfig(env: NodeJS.ProcessEnv): Config` with `Config = { bolClientId: string; bolClientSecret: string; readOnly: boolean; bolDemo: boolean; tz: string; dataDir: string; invoicesDir: string; port: number; chromiumPath?: string }`; `securityHeaders: RequestHandler`; `csrfGuard: RequestHandler`; `createApp(deps: AppDeps): Express` where `AppDeps` grows per task (start with `{ config, db }`).

- [ ] **Step 1: package.json** — `"type": "module"`, scripts `"test": "node --test test/"`, `"typecheck": "tsc --noEmit"`, `"start": "node src/index.ts"`; deps `express@5`; dev deps `typescript`, `@types/express`, `@types/node`. tsconfig: `"module":"nodenext"`, `"noEmit":true`, `"allowImportingTsExtensions":true`, `"erasableSyntaxOnly":true`, `"verbatimModuleSyntax":true`, `"strict":true`. Imports use `.ts` extensions.
- [ ] **Step 2: Write failing tests**

```ts
test('loadConfig defaults', () => {
  const c = loadConfig({ BOL_CLIENT_ID: 'id', BOL_CLIENT_SECRET: 's' });
  assert.deepEqual([c.readOnly, c.bolDemo, c.tz, c.dataDir, c.invoicesDir, c.port],
    [false, false, 'Europe/Amsterdam', '/data', '/invoices', 3000]);
});
test('READ_ONLY accepts true/1/yes', () => { for (const v of ['true','1','yes']) assert.equal(loadConfig({ ...base, READ_ONLY: v }).readOnly, true); });
test('missing credentials throws, message names the variable', () => assert.throws(() => loadConfig({}), /BOL_CLIENT_ID/));
// security.test.ts — use createApp with a stub db and supertest-free fetch against app.listen(0)
test('POST with Sec-Fetch-Site: cross-site → 403', ...);
test('POST with Sec-Fetch-Site: same-origin → passes', ...);
test('POST without Sec-Fetch-Site, Origin host == Host → passes; mismatched → 403', ...);
test('GET is never blocked by csrfGuard', ...);
test('responses carry CSP default-src \'self\', X-Content-Type-Options nosniff, frame-ancestors \'self\'', ...);
test('GET /healthz → 200 {ok:true} when db answers SELECT 1', ...);
```

- [ ] **Step 3: Run** `cd server && npm test` — Expected: FAIL (modules missing).
- [ ] **Step 4: Implement.** CSP: `default-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'self'`. Origin fallback compares `new URL(origin).host` with `x-forwarded-host ?? host`. `createApp` serves `../web/dist` statically (if present) with SPA fallback to `index.html` for non-`/api` GETs.
- [ ] **Step 5: Run** `npm test && npm run typecheck` — Expected: PASS.
- [ ] **Step 6: Commit** `feat(server): scaffold, config, security headers, CSRF guard, healthz`

### Task 2: Database

**Files:**
- Create: `server/src/db.ts`
- Test: `server/test/db.test.ts`

**Interfaces:**
- Produces:
  - `openDb(path: string): Db` (`path` `':memory:'` in tests; file mode 0600; `PRAGMA journal_mode=WAL; busy_timeout=5000`).
  - Schema: `invoices(id INTEGER PK, invoice_number TEXT UNIQUE NOT NULL, order_number TEXT UNIQUE NOT NULL, customer_name TEXT NOT NULL, total_incl_vat INTEGER NOT NULL, issued_at TEXT NOT NULL)`; `bol_uploads(invoice_id INTEGER REFERENCES invoices, shipment_id TEXT UNIQUE NOT NULL, status TEXT NOT NULL, process_id TEXT, updated_at TEXT NOT NULL)`; `counters(scope TEXT PK, next_value INTEGER NOT NULL)`; `settings(key TEXT PK, value TEXT NOT NULL)`.
  - `getSettings(db): Settings`, `saveSettings(db, patch: Partial<Settings>): Settings`.
  - `Settings = { companyName, street, postalCode, city, kvk, btw, iban, email, extraLines: string[], logoFile: string|null, font: string /* bundled id or 'custom' */, customFontFile: string|null, accentColor: string, headerText, paymentLine, thankYouText, closingText, signatureName, footerText, numberFormat: string }`.
  - Defaults: `paymentLine: 'Betaald via bol.com'`, `thankYouText: 'Hartelijk dank voor uw aankoop.'`, `closingText: 'Met vriendelijke groet,'`, `accentColor: '#1f4e79'`, `font: 'inter'`, `numberFormat: '{YYYY}-{NUMBER:4}'`, all others `''`/`[]`/`null`.
  - `findInvoiceByOrder(db, orderNumber): InvoiceRow | undefined`, `findInvoiceByNumber(db, n)`, `listInvoices(db): (InvoiceRow & { uploadStatus: 'none'|'processing'|'success'|'failed'|'partial' })[]` newest first, `listUploads(db, invoiceId)`, `upsertUpload(db, row)`.
  - `transaction<T>(db, fn: () => T): T` using `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`.

- [ ] **Step 1: Failing tests** — settings round-trip returns defaults then merged patch; `extraLines` survives as array; inserting two invoices with the same `order_number` throws; `listInvoices` aggregates upload status (`none` with no rows, `partial` when one of two shipments `success`, `failed` if any failed and none processing); `transaction` rolls back when `fn` throws.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (settings stored as JSON per key). **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(server): sqlite schema, settings, invoice queries`

### Task 3: Money and invoice numbering

**Files:**
- Create: `server/src/money.ts`, `server/src/numbering.ts`, `server/src/format.ts`
- Test: `server/test/money.test.ts`, `server/test/numbering.test.ts`

**Interfaces:**
- Produces:
  - `computeTotals(lines: {quantity: number; unitPrice: Cents}[], shipping: Cents | null): { total: Cents; vat: Cents; subtotal: Cents }`
  - In `format.ts` (no Node imports; the web imports it too): `formatEuro(c: Cents): string` and `formatDate(isoOrDate: string | Date, tz: string): string` (`d-m-yyyy`), both thin `Intl` wrappers.
  - `validateFormat(format: string): string | null` (Dutch error or null)
  - `formatInvoiceNumber(format: string, n: number, date: Date, tz: string): string`
  - `counterScope(format: string, date: Date, tz: string): string` → `'2026'` or `'global'`
  - `parseInvoiceNumber(format: string, s: string): { year?: number; n: number } | null`
  - `peekNextNumber(db, format, date, tz): { scope: string; value: number; formatted: string }` (counter row missing → value 1)
  - `wouldCollide(db, format: string, nextValue: number, date: Date, tz: string): boolean` — true if any existing `invoice_number` parses under `format` with the same year (when the format has one) and `n >= nextValue`.
  - `setNextValue(db, scope, value)`.

- [ ] **Step 1: Failing tests**

```ts
assert.deepEqual(computeTotals([{quantity:1, unitPrice:12100}], null), {total:12100, vat:2100, subtotal:10000});
assert.deepEqual(computeTotals([{quantity:1, unitPrice:1000}], null), {total:1000, vat:174, subtotal:826});
assert.deepEqual(computeTotals([{quantity:3, unitPrice:333}, {quantity:1, unitPrice:1}], 495), {total:1495, vat:259, subtotal:1236});
assert.deepEqual(computeTotals([], null), {total:0, vat:0, subtotal:0});
assert.equal(formatEuro(123456), '€ 1.234,56');  // normalise NBSP in the assertion
assert.equal(formatInvoiceNumber('F{YYYY}-{NUMBER:4}', 1, d('2026-03-01'), tz), 'F2026-0001');
assert.equal(formatInvoiceNumber('{YY}{NUMBER:4}', 17, d('2026-03-01'), tz), '260017');
assert.equal(formatInvoiceNumber('{NUMBER:3}', 1234, d('2026-03-01'), tz), '1234'); // padding never truncates
assert.equal(counterScope('F{YYYY}-{NUMBER:4}', d('2026-12-31T23:30:00Z'), 'Europe/Amsterdam'), '2027'); // tz matters
assert.equal(counterScope('INV-{NUMBER:5}', d('2026-01-01'), tz), 'global');
assert.match(validateFormat('F{YYYY}')!, /NUMBER/);          // NUMBER required, exactly once
assert.match(validateFormat('F {NUMBER:4}')!, /teken/);      // space not allowed
assert.equal(validateFormat('F{YYYY}/{NUMBER:4}'), null);
assert.deepEqual(parseInvoiceNumber('F{YYYY}-{NUMBER:4}', 'F2026-0042'), {year:2026, n:42});
// wouldCollide: with 'F2026-0005' stored → wouldCollide(fmt, 5, 2026) true, (fmt, 6, 2026) false, (fmt, 1, 2027) false
// peekNextNumber with no counter row → value 1
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (build a regex from the format for parsing; year from `Intl.DateTimeFormat('en', {timeZone: tz, year: 'numeric'})`). **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(server): VAT totals and configurable invoice numbering`

### Task 4: bol HTTP client

**Files:**
- Create: `server/src/bol/client.ts`
- Test: `server/test/bol-client.test.ts`

**Interfaces:**
- Consumes: `Config`.
- Produces: `class BolClient { constructor(opts: { clientId; clientSecret; demo: boolean; readOnly: boolean; fetch?: typeof fetch; sleep?: (ms) => Promise<void> }); request<T>(method: string, path: string, init?: { query?: Record<string,string>; body?: BodyInit; contentType?: string }): Promise<{ status: number; json: T | null }> }`; errors `ReadOnlyError`, `BolNotFoundError`, `BolError(status, message)` — messages never include headers or tokens.
- Token: `POST https://login.bol.com/token?grant_type=client_credentials`, Basic auth, cache until `expires_in − 30 s`. Base URL `https://api.bol.com/retailer` or `https://api.bol.com/retailer-demo` when `demo`. `Accept: application/vnd.retailer.v10+json`. (Verify both URLs against the current docs; note the API version in a comment.)

- [ ] **Step 1: Failing tests** (inject fake `fetch` and instant `sleep`):

```ts
test('readOnly blocks PUT/POST/DELETE before any fetch', async () => { /* expect ReadOnlyError, fetch call count 0 */ });
test('readOnly allows GET', ...);
test('429 with Retry-After: 3 → sleeps 3000ms then retries; gives up after 5 attempts with BolError(429)', ...);
test('401 → token refreshed once and request retried; second 401 → BolError(401)', ...);
test('token reused across requests until expiry', ...);
test('404 → BolNotFoundError', ...);
test('error messages contain neither the secret nor "Bearer"', ...);
test('demo uses /retailer-demo base', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(server): bol API client with token cache, retry, read-only guard`

### Task 5: bol endpoints and order mapping

**Files:**
- Create: `server/src/bol/types.ts`, `server/src/bol/api.ts`, `server/test/fixtures/order-single.json`, `order-partial.json`, `order-business.json`, `shipments.json`, `invoice-requests.json`
- Test: `server/test/bol-api.test.ts`

**Interfaces:**
- Consumes: `BolClient`.
- Produces (`class BolApi { constructor(client: BolClient) }`):
  - `getOrder(orderId: string): Promise<OrderData>` — calls `GET /orders/{id}` and `GET /shipments?order-id={id}` in parallel (`Promise.all`); maps items with `quantityShipped`/`quantityCancelled`, `shipDate` from the shipment containing the item, `shipmentIds` from shipments; `customer` from `billingDetails`, falling back to `shipmentDetails`; `name` = first name + surname; `street` = street + house number + extension; `shippingCost` = `null` unless the v10 payload has a documented shipping-cost field (open item; confirmed later by hand against real data with `READ_ONLY=true`, never by logging order payloads).
  - `listInvoiceRequests(): Promise<InvoiceRequest[]>` (`{ orderId, shipmentId, requestedAt, status }`), cached 60 s, `listInvoiceRequests({ refresh: true })` bypasses.
  - `getPrimaryImageUrl(ean: string): Promise<string | null>` (`GET /products/{ean}/assets?usage=PRIMARY`; take the PRIMARY asset's URL).
  - `uploadInvoice(shipmentId: string, pdf: Buffer): Promise<string /* processStatusId */>`.
  - `getProcessStatus(id: string): Promise<'pending'|'success'|'failure'>`.
  - `invoiceableItems(o: OrderData): OrderItem[]` (exported pure helper: items with `quantityShipped > 0`) and `latestShipDate(items): string | undefined`.
- Fixtures: invented data shaped like the v10 OpenAPI examples. Read the spec for exact field names and the upload method/path (spec says `PUT /shipments/invoices/{shipment-id}`; confirm and use what the OpenAPI spec says).

- [ ] **Step 1: Failing tests** — single order maps to one item, customer name/address correct, `shipmentIds` = `['S1']`; partial order (one item shipped, one cancelled, one open) → `invoiceableItems` returns only the shipped one, `latestShipDate` correct across two shipments; business order → `company` and `vatNumber` set; no billingDetails → falls back to shipment details; requests list cached (second call no fetch) unless `refresh`; `getPrimaryImageUrl` returns null when bol returns no PRIMARY asset.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(server): bol orders, shipments, invoice requests, assets, upload`

### Task 6: Chromium renderer and fonts

**Files:**
- Create: `server/src/render/browser.ts`, `server/src/render/fonts.ts` (dev dep `pdfjs-dist` for PDF text assertions)
- Test: `server/test/renderer.test.ts`

**Interfaces:**
- Produces:
  - `class Renderer { static launch(opts: { executablePath?: string }): Promise<Renderer>; renderPdf(html: string): Promise<Buffer> /* footer 'Pagina X van Y' hardcoded */; rasterize(input: Buffer, mime: string, maxPx: number): Promise<Buffer /* PNG */>; close(): Promise<void> }`
  - `BUNDLED_FONTS: { id: string; label: string; css: string /* @font-face with data URI */ }[]` — ids `inter`, `source-serif-4`, `ibm-plex-sans`, `lora` (from `@fontsource/*` woff2, latin subset, 400 + 700), loaded once at startup. `fontFaceCss(settings: Settings, dataDir: string): string` returns the CSS for the chosen font (custom font file → data URI).
- `renderPdf`: new context with `javaScriptEnabled: false`; `page.route('**/*', r => r.abort())` before `setContent(html, { waitUntil: 'load' })`; `page.pdf({ format: 'A4', printBackground: true, displayHeaderFooter: true, footerTemplate: <span class=pageNumber>/<span class=totalPages>, margin top/bottom 18mm, sides 0 })`. Context closed in `finally`.
- `rasterize`: render `<img src=data:…>` in a page sized to the image scaled to `maxPx`, screenshot as PNG with transparent background.

- [ ] **Step 1: Failing tests** (real Chromium; tests use `CHROMIUM_PATH` if set):

```ts
test('renderPdf returns a PDF', async () => assert.equal(pdf.subarray(0,5).toString(), '%PDF-'));
test('external resources are never fetched', async () => { /* html with <img src="http://127.0.0.1:{port}/x.png"> served by a local server counting hits → 0 hits */ });
test('scripts do not run', async () => { /* <script>document.body.innerText="RAN"</script> → PDF text lacks RAN (use pdf text extraction via pdfjs-dist legacy build) */ });
test('40-row table spans pages, header repeated, footer "Pagina 1 van N"', async () => { /* count pages ≥2, each page text contains the header label and "Pagina k van N" */ });
test('rasterize: 1000×500 PNG → width 160', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(server): sandboxed Chromium PDF renderer and bundled fonts`

### Task 7: Invoice template

**Files:**
- Create: `server/src/render/template.ts`
- Test: `server/test/template.test.ts`

**Interfaces:**
- Consumes: `Snapshot`, `Settings`, `computeTotals`, `formatEuro`, `invoiceableItems`, `latestShipDate`, `fontFaceCss`.
- Produces: `renderInvoiceHtml(input: { snapshot: Snapshot; settings: Settings; fontCss: string; logoDataUri: string | null; invoiceNumber: string; invoiceDate: Date; tz: string; shippingCost: Cents | null /* already resolved, see Task 9 */; preview: boolean }): string` — pure.
- Content (Dutch labels): logo or company-name wordmark; company block (name, address, KVK, BTW, IBAN, email, extra lines; empty ones skipped); title "Factuur"; meta: Factuurnummer, Factuurdatum, Leverdatum, Bestelnummer bol; customer block in the order company → "BTW: {vat}" → ("T.a.v. " if company) + name → street → postal code + city → country if not NL; header text; table with thead `Artikel | EAN | Aantal | Prijs | Totaal` and a thumbnail cell (empty if none); quantity = `quantityShipped`; shipping row "Verzendkosten" when `shippingCost` > 0; totals "Subtotaal (excl. btw)", "Btw 21%", "Totaal (incl. btw)"; payment line; thank-you, closing, signature; footer text. `preview` adds a diagonal "VOORBEELD" watermark (fixed-position, low opacity, repeats on each page). Accent colour from settings, validated `^#[0-9a-fA-F]{6}$` else default. Layout: clean modern default per spec; keep sections as separate small functions so they can be rearranged later.

- [ ] **Step 1: Failing tests**

```ts
test('escapes customer text', () => { /* name '<script>x</script> & Co' → html contains '&lt;script&gt;' and '&amp; Co', not '<script>x' */ });
test('keeps apostrophes and diacritics readable', () => { /* "'s-Hertogenbosch", 'Müller' present (escaped apostrophe ok) */ });
test('T.a.v. only with company', ...);
test('only shipped quantities listed; cancelled items absent', ...);
test('totals match computeTotals incl. shipping', ...);
test('preview flag adds VOORBEELD, final does not', ...);
test('empty company fields produce no empty lines/labels', ...);
test('bad accent colour falls back to default', ...);
test('same input → identical output', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(server): invoice HTML template`

### Task 8: Thumbnails and snapshots

**Files:**
- Create: `server/src/images.ts`, `server/src/snapshots.ts`
- Test: `server/test/images.test.ts`, `server/test/snapshots.test.ts`

**Interfaces:**
- Consumes: `BolApi.getPrimaryImageUrl`, `Renderer.rasterize`.
- Produces:
  - `class ThumbnailCache { constructor(opts: { dir: string /* {dataDir}/thumbs */; api: BolApi; renderer: Renderer; fetch?: typeof fetch }); get(ean: string): Promise<string | null /* data URI */> }` — disk hit → data URI; miss → asset URL → download (5 s timeout, ≤ 5 MB, `image/*` only) → rasterize to 160 px → write `{ean}.png` (EAN validated `^\d{8,14}$`) → data URI. Any failure → `null`, logged without URLs' query strings. Also `getMany(eans: string[]): Promise<Record<string, string>>` — dedupes EANs, at most 4 in flight, shares in-flight promises between concurrent callers.
  - `class SnapshotStore { constructor(ttlMs = 30*60_000, now = Date.now); put(data: OrderData, thumbnails): Snapshot; get(id): Snapshot | undefined /* undefined when expired; expired entries deleted */ }`.

- [ ] **Step 1: Failing tests** — cache hit makes no API/fetch call; failed download → null and no file; invalid EAN → null without any call; snapshot expires after TTL (inject `now`); ids are unguessable (`crypto.randomUUID`).
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(server): thumbnail cache and in-memory order snapshots`

### Task 9: Order, preview and confirm API

**Files:**
- Create: `server/src/invoices.ts`, `server/src/routes/orders.ts`, `server/src/routes/invoices.ts`
- Modify: `server/src/app.ts` (mount routes, extend `AppDeps` with `api, renderer, thumbs, snapshots`)
- Test: `server/test/invoices.test.ts`, `server/test/routes-orders.test.ts`

**Interfaces:**
- Produces:
  - Effective shipping is resolved once in `invoices.ts`: `snapshot.shippingCost ?? manualShipping` (the manual value is only accepted when the snapshot has none); only that value reaches the template and the stored total.
  - `previewPdf(deps, snapshotId: string, manualShipping: Cents | null): Promise<Buffer>` — uses `peekNextNumber` for the number, `preview: true`.
  - Font CSS and logo data URI are built once and cached in memory, rebuilt when settings are saved (`deps.assets.get()` / `deps.assets.invalidate()`).
  - `confirmInvoice(deps, snapshotId: string, shippingCost: Cents | null, now = new Date()): Promise<{ invoiceNumber: string }>` — exactly the spec's 5-step algorithm: refuse if `findInvoiceByOrder`; refuse with `NothingToInvoiceError` if `invoiceableItems` empty; peek candidate; render (`preview: false`); write `{invoicesDir}/.tmp-{uuid}.pdf`; `transaction`: re-check counter == candidate and no invoice for order, `setNextValue(scope, value+1)`, insert row (`customer_name` = company or name, `total_incl_vat`) and one `bol_uploads` row per `snapshot.shipmentIds` with status `none`; rename to `{invoiceNumber with / → -}.pdf`; on re-check failure delete temp and loop (max 3 tries).
  - Routes (all JSON errors `{ error: string /* Dutch */ }`):
    - `GET /api/requests?refresh=1` → `InvoiceRequest[]` (+ `invoiceNumber` if already invoiced).
    - `GET /api/orders/:orderId` → `{ snapshotId, order: OrderData & { thumbnails }, existingInvoice: string | null, unshippedCount: number }`. `orderId` trimmed, must match `^\d{6,20}$` else 400 "Ongeldig bestelnummer"; `BolNotFoundError` → 404 "Bestelling niet gevonden of ouder dan 3 maanden".
    - `POST /api/snapshots/:id/preview` body `{ shippingCost: Cents | null }` → `application/pdf`.
    - `POST /api/snapshots/:id/confirm` body `{ shippingCost }` → `{ invoiceNumber }`; unknown/expired snapshot → 410 "Deze bestelling is verlopen, laad hem opnieuw"; already invoiced → 409 with `invoiceNumber`; nothing shipped → 422.
    - `GET /api/invoices` → `listInvoices`; `GET /api/invoices/:number` → row + uploads; `GET /api/invoices/:number/pdf?download=1` → file (`Content-Disposition` inline or attachment; filename sanitised).
  - `shippingCost` validation: integer 0…100000 or null, else 400.

- [ ] **Step 1: Failing tests** (fake `BolApi` backed by fixtures, real `Renderer`, temp dirs):

```ts
test('two concurrent confirms on one snapshot → one invoice, other gets 409', ...);
test('concurrent confirms on two orders → distinct consecutive numbers', ...);
test('render failure → no row, no file, counter unchanged', ...);
test('expired snapshot → 410, counter unchanged, invoices dir empty', ...);
test('order with nothing shipped → 422', ...);
test('GET /api/orders/" 12ab " → 400; unknown → 404 Dutch message', ...);
test('preview does not advance the counter', ...);
test('year rollover: last invoice 2026-0007, confirm on 2027-01-01 → 2027-0001', ...);
test('stored PDF is byte-identical on re-download', ...);
test('confirm creates one bol_uploads row (status none) per shipment', ...);
test('manual shipping ignored when the snapshot has a bol shipping cost', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(server): order lookup, preview and race-safe confirm`

### Task 10: Upload to bol

**Files:**
- Create: `server/src/uploads.ts`, `server/src/routes/uploads.ts`
- Modify: `server/src/app.ts`
- Test: `server/test/uploads.test.ts`

**Interfaces:**
- Consumes: `BolApi.uploadInvoice`, `getProcessStatus`, `upsertUpload`, `listUploads`.
- Produces:
  - `startUpload(deps, invoiceNumber: string, shipmentIds: string[]): Promise<void>` — for each shipment without a `success` row: read the stored PDF (refuse if > 2 MB), `uploadInvoice`, row `processing` with `process_id`, then poll in the background at 2, 4, 8, 16, 30… s up to 5 min → `success` / `failed`, or stays `processing` after the limit. Only `processing` rows are polled. `resumePolling(deps)` runs at startup for all `processing` rows with a `process_id`. After the 5-minute give-up, "Status opnieuw controleren" restarts polling for that invoice.
  - Shipment ids come from the `bol_uploads` rows created at confirm (no extra bol call).
  - Routes: `POST /api/invoices/:number/upload` → 202; `POST /api/invoices/:number/upload/refresh` → re-poll processing rows once; `GET /api/config` → `{ readOnly: boolean, demo: boolean }` for the UI. `READ_ONLY` → 403 "Alleen-lezen modus: uploaden staat uit" (the client's `ReadOnlyError` mapped).
- Note: bol's "virus detected" shows up on the invoice-requests list; map it to `failed` if present when refreshing.

- [ ] **Step 1: Failing tests** (fake api, fake timers via injected `sleep`): two shipments → two uploads and two rows; existing `success` row skipped on retry; failure then retry → success; READ_ONLY → 403 and no `uploadInvoice` call; poll schedule exactly 2,4,8,16,30,30… and stops at 5 min with `processing`; PDF > 2 MB refused before calling bol; `resumePolling` picks up a `processing` row left from a previous run.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(server): upload invoices to bol per shipment with status polling`

### Task 11: Settings API, logo and font upload, sample preview

**Files:**
- Create: `server/src/routes/settings.ts`, `server/src/sampleSnapshot.ts` (production code: the route uses it)
- Modify: `server/src/app.ts`, `server/src/index.ts` (wire everything: `loadConfig`, `openDb({dataDir}/bolwerken.db)`, `Renderer.launch`, `BolApi`, caches; create dirs; graceful shutdown closes the browser)
- Test: `server/test/settings.test.ts`

**Interfaces:**
- Routes:
  - `GET /api/settings` → `{ settings, fonts: {id,label}[], next: { scope, value, formatted } }`.
  - `PUT /api/settings` body `Partial<Settings> & { nextNumber?: number }` → validates `numberFormat` (`validateFormat`), `accentColor`, string lengths (≤ 500, extraLines ≤ 6); if `numberFormat` or `nextNumber` changes, refuse with 409 "Dit nummer is al gebruikt" when `wouldCollide`; saves and `setNextValue`.
  - `GET /api/settings/number-example?format=…&next=…` → `{ formatted } | { error }` (live example).
  - `POST /api/settings/logo` (raw body, `Content-Type` image/png|jpeg|svg+xml, ≤ 1 MB; sniff magic bytes / `<svg` root) → `rasterize(…, 600)` → `{dataDir}/logo-{uuid}.png`, old file removed. `DELETE /api/settings/logo`.
  - `POST /api/settings/font` (ttf/otf/woff2 by magic bytes, ≤ 2 MB) → `{dataDir}/font-{uuid}.{ext}`, sets `font: 'custom'`.
  - `POST /api/settings/sample-preview` body `Partial<Settings>` (unsaved edits) → PDF from `sampleSnapshot.ts` (invented "Voorbeeld BV" data, 3 items), `preview: true`.
- Raw-body uploads via `express.raw({ limit })` on those routes only.

- [ ] **Step 1: Failing tests** — PUT with a format lacking `{NUMBER` → 400; colliding nextNumber → 409 and nothing saved; valid change saved and counter set; logo with PNG header but `.svg` content type mismatch → 400; 2 MB logo → 413; logo stored under generated name (response never echoes a path); sample preview returns `%PDF-`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS; then `npm start` with `BOL_DEMO=true READ_ONLY=true` and dummy credentials, `curl localhost:3000/healthz` → `{"ok":true}`.
- [ ] **Step 5: Commit** `feat(server): settings, logo/font upload, sample preview, startup wiring`

### Task 12: Web scaffold, Home and Order overview

**Files:**
- Create: `web/package.json`, `web/vite.config.ts` (dev proxy `/api` → `localhost:3000`), `web/tailwind.config.js`, `web/postcss.config.js`, `web/index.html`, `web/src/main.tsx`, `web/src/App.tsx`, `web/src/api.ts`, `web/src/pages/Home.tsx`, `web/src/pages/Order.tsx`
- Test: `web/test/api.test.ts` (node:test: `ApiError` parsing only)

**Interfaces:**
- Produces: `api.ts` with typed `getRequests(refresh?)`, `getOrder(id)`, `preview(snapshotId, shippingCost) → Blob`, `confirm(...)`, `getInvoices()`, `getInvoice(n)`, `upload(n)`, `refreshUpload(n)`, `getSettings()`, `saveSettings()`, `numberExample()`, `uploadLogo(file)`, `uploadFont(file)`, `samplePreview(settings)`, `getConfig()`; every call throws `ApiError(status, message)` with the server's Dutch `error`. Formatting comes from `../../server/src/format.ts`.
- Routes: `/` Home, `/bestelling/:orderId` Order, `/bestelling/:orderId/voorbeeld` Preview (Task 13), `/factuur/:number` Invoice (Task 13), `/historie` History, `/instellingen` Settings (Task 14).
- Home: order-number input (numeric keyboard `inputMode="numeric"`, trims spaces) + "Open"; list of open requests with refresh button and loading/"bol is druk, even geduld" states; links to History and Settings.
- Order: summary per spec (customer block, dates, items with thumbnails, cancelled greyed out, unshipped warning "N artikel(en) nog niet verzonden; die komen niet op de factuur"); existing invoice → banner with link instead of the "Factuur maken" button; errors shown inline with a "Opnieuw" button.
- Mobile-first: single column under 640 px, tap targets ≥ 44 px.

- [ ] **Step 1: Failing test** for `ApiError` parsing (status + Dutch message, non-JSON body fallback).
- [ ] **Step 2: Run** `cd web && npm test` — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS; `npm run build` succeeds.
- [ ] **Step 5: Verify in a browser:** run server (`BOL_DEMO=true READ_ONLY=true`) + `npm run dev`; with Playwright at viewport 390×844, open a demo order number and screenshot Home and Order (deviceScaleFactor 1); check no horizontal scroll.
- [ ] **Step 6: Commit** `feat(web): scaffold, home and order overview`

### Task 13: Preview and issued-invoice screens

**Files:**
- Create: `web/src/components/PdfView.tsx`, `web/src/pages/Preview.tsx`, `web/src/pages/Invoice.tsx`

**Interfaces:**
- Consumes: `api.preview`, `api.confirm`, `api.getInvoice`, `api.upload`, `api.refreshUpload`, `api.getConfig`.
- `PdfView({ data: Blob | string })`: `pdfjs-dist` with its worker bundled by Vite (no CDN); renders every page to canvas at container width × devicePixelRatio; shows a spinner while loading.
- Preview: renders the preview PDF; "Verzendkosten (incl. btw)" input (euros, comma or dot, → cents) shown when `order.shippingCost === null`, debounced 800 ms re-preview; buttons "Terug" and "Bevestigen" (disabled while a request is in flight). 410 → message + button that reloads the order. On success navigate to `/factuur/:number`.
- Invoice: PdfView of the stored PDF; buttons "Downloaden" (`?download=1`), "Afdrukken" (desktop: hidden iframe → `contentWindow.print()`; when that throws or on touch devices: open the PDF URL in a new tab), "Uploaden naar bol" (hidden when all shipments succeeded; disabled with "Alleen-lezen modus" note when `readOnly`); per-shipment status list, re-read from `GET /api/invoices/:number` (DB only, never bol) every 5 s while any is `processing`, plus "Status opnieuw controleren".

- [ ] **Step 1: Verify in a browser** (demo + read-only): open order → preview shows pages with VOORBEELD → enter shipping 4,95 → preview updates → confirm → invoice screen shows the PDF without watermark; download works; upload button disabled with note. Screenshots at 390×844 and 1280×800.
- [ ] **Step 2: Commit** `feat(web): invoice preview, confirm and issued-invoice actions`

### Task 14: History and Settings screens

**Files:**
- Create: `web/src/pages/History.tsx`, `web/src/pages/Settings.tsx`

**Interfaces:**
- History: table on desktop / cards on mobile: number, date, order number, customer, total, upload status badge (Niet geüpload / Bezig / Geüpload / Deels / Mislukt); filter box (client-side, case-insensitive, over those fields); tap → `/factuur/:number`.
- Settings: sections Bedrijf, Logo (upload/remove, preview), Lettertype (bundled list + upload), Kleur (`<input type=color>`), Teksten, Factuurnummer (format field with placeholder help `{YYYY} {YY} {NUMBER:4}`, next-number field, live example via `numberExample`, inline errors); "Voorbeeld bekijken" renders `samplePreview` of unsaved edits in `PdfView`; "Opslaan" shows server errors inline (409 collision message).

- [ ] **Step 1: Verify in a browser:** change format to `F{YYYY}-{NUMBER:4}` → example updates; set next number below an existing one → 409 shown; upload a logo → sample preview shows it; history filter narrows rows. Screenshots at 390×844.
- [ ] **Step 2: Commit** `feat(web): history and settings`

### Task 15: Docker, compose, CI, README

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `docker-compose.example.yml`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`
- Modify: `README.md`

**Interfaces:**
- Dockerfile: stage 1 `node:26-bookworm-slim` builds `web/dist`; stage 2 installs server prod deps; runtime `node:26-bookworm-slim` with `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`, `npx playwright-core install --with-deps chromium` (version matching the `playwright-core` dep), copies server `src` + `node_modules` + `web/dist`, `USER node`, `EXPOSE 3000`, `HEALTHCHECK` curl-free (`node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`), `CMD ["node","src/index.ts"]`. Chromium launched with `--no-sandbox` only when running in the container (env `CHROMIUM_NO_SANDBOX=1` set in the image) — document why (non-root container without user namespaces).
- Compose example: service `bolwerken`, image `ghcr.io/x3n0n10/bolwerken:latest`, volumes `./data:/data`, `./invoices:/invoices`, env from `.env`, `read_only: true` + `tmpfs: /tmp`, no `ports:`, joins external network `pangolin` (comment: the network your Pangolin/newt container is on).
- ci.yml (PR + push to main): server `npm ci`, `npm run typecheck`, `npx playwright-core install --with-deps chromium`, `npm test`; web `npm ci`, `npm test`, `npm run build`; `docker build .` (no push).
- release.yml (tag `v*`): build and push `ghcr.io/x3n0n10/bolwerken:{version}` and `:latest` with `GITHUB_TOKEN`.
- README: what it does, env vars table (incl. READ_ONLY / BOL_DEMO), compose setup with Pangolin, volume ownership (uid 1000), backups (`/data` + `/invoices`), how to get bol API credentials (partner platform → API settings), development commands.

- [ ] **Step 1:** `docker build -t bolwerken:dev .` — succeeds.
- [ ] **Step 2:** `docker run --rm -e BOL_CLIENT_ID=x -e BOL_CLIENT_SECRET=y -e BOL_DEMO=true -e READ_ONLY=true -v $PWD/tmpdata:/data -v $PWD/tmpinv:/invoices bolwerken:dev` → healthcheck turns healthy; sample preview via `curl -X POST` with `Sec-Fetch-Site: same-origin` returns `%PDF-`.
- [ ] **Step 3: Commit** `build: Docker image, compose example, CI and release workflows, README`

---

## After the build (not tasks)

- With real credentials and `READ_ONLY=true`: check whether orders carry shipping costs and whether consumer invoice requests appear; update `getOrder` mapping / spec open items accordingly.
- Layout session with mockups to replace the default template layout.
