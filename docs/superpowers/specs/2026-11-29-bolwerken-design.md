# bolwerken — design

Date: 2026-11-29
Status: approved 2026-11-29

## Intent

A small retailer sells on the bol.com partner platform. Buyers sometimes ask
for an invoice. Today the owner (the only user, "the user" below) does this by
hand: look the order up in the seller dashboard, fill in an Apple Pages
template, export a PDF, send it. This app replaces that with a few clicks:
pick the order, check a preview, confirm, then download / print / upload the
invoice to bol.

Success: answering an invoice request takes under a minute, from a laptop or a
phone, and every issued invoice is kept and can be found again.

## Goals

- Show open invoice requests from bol; also allow lookup by bol order number.
- Show a short order overview, then an exact preview of the invoice.
- On confirm: assign the order's invoice number, render the PDF, save it, record
  it in the history.
- After confirm: download the PDF, print it, or upload it to bol for that
  order's shipment.
- History of issued invoices (invoice number, order number, customer name,
  total, date) that loads instantly; re-download any saved PDF.
- Customizable invoice: logo, font, colours, header text, footer text, company
  details, invoice-number format.
- Works well on a phone.
- Runs as a single self-hosted Docker container.

## Non-goals

- Searching orders by customer name (the bol API only lists orders by date,
  ~3 months back, heavily rate-limited; not worth it).
- VAT rates other than 21%, reverse charge, foreign VAT cases. All goods are
  21%. Buyers are consumers or Dutch businesses; for businesses the invoice
  shows their company details, VAT stays 21%.
- Emailing invoices from the app. The user replies to the buyer himself, or
  uploads to bol.
- Its own login / user management. Authentication is done by the reverse proxy.
- Multiple shops / multiple bol accounts.
- Credit notes / correction invoices (may come later; see Open items).
- A drag-and-drop layout editor. Where elements sit on the page is decided in a
  later discussion; see Open items.

## Anti-goals (would make it a failure even if it works)

- Two invoices with the same number, or an issued invoice that silently
  changes afterwards.
- A preview that differs from the PDF that gets saved or uploaded.
- Storing order data beyond what is listed under Data below.
- Leaking the bol API credentials or customer data (logs, third-party
  requests, exposed ports).

## Constraints

### bol Retailer API (v10)

- Auth: OAuth2 client credentials (client id + secret → short-lived bearer
  token). Credentials come from environment variables.
- `GET /retailer/orders/{order-id}`: returns open items plus items shipped or
  cancelled within the last ~3 months. Rate-limited to roughly 8 requests per
  minute (check the live limits resource). Older orders are not retrievable.
- Invoice requests: `GET` list of invoice requests (status, virus-scan result).
  May only cover business customers; consumer requests may arrive only by
  email. Verify against the real account. Cache the list for ~1 minute, with a
  manual refresh button.
- Invoice upload: `PUT /retailer/shipments/invoices/{shipment-id}`, PDF ≤ 2 MB,
  shipment must not already have an invoice. Async: returns a process status
  id; poll it with backoff (e.g. 2 s, 4 s, 8 s … capped at 30 s, give up after
  ~5 min and show "still processing, check later"). The shipment id is found
  via the shipments list filtered by order id (confirm the filter in the spec).
- Product image: "Get product assets" by EAN, `PRIMARY` label = main image.
- All rate-limited calls must back off on HTTP 429 using the `Retry-After`
  header and show a clear "bol is busy, retrying" state rather than an error.
- Exact request/response fields: read the v10 OpenAPI spec while building;
  note the version in the code. (bol is rolling out v11 for some resources.)

Docs: <https://api.bol.com/retailer/public/Retailer-API/v10/functional/retailer-api/orders-shipments.html>,
<https://api.bol.com/retailer/public/Retailer-API/v10/functional/retailer-api/customer-invoices.html>,
<https://api.bol.com/retailer/public/Retailer-API/conventions.html>.

### Dutch invoice rules

An invoice must carry: invoice date, unique sequential invoice number, seller
name + address, KVK number, BTW number, customer name + address, delivery date,
quantity and description of goods, price excl. VAT, VAT rate and amount, total.
Issued invoices must be kept for 7 years, which is why PDFs are stored.

### Hosting

- Single container. Persistent volumes: `/data` (SQLite + uploaded logo/fonts)
  and `/invoices` (PDFs). The user mounts these.
- Reached only through an authenticating reverse proxy: the proxy (or its
  connector container) shares a Docker network with the app. The app publishes no host ports in the example
  compose file.
- The proxy does authentication. The app trusts it and has no login.

## Approaches considered

All three: single container, SQLite, mounted PDF folder. They differ in PDF
rendering.

- **A. TypeScript (Node) + React, PDF via headless Chromium (Playwright)
  — chosen.** The invoice is an HTML/CSS template. The on-screen preview is
  that same HTML; the PDF is Chromium printing it. Preview equals PDF by
  construction; multi-page tables with repeated headers and page X of Y are
  native. Same stack as the user's other projects. Cost: ~400 MB image, a few
  hundred MB RAM while rendering.
- **B. Python + WeasyPrint.** Lighter image, but preview (browser) and PDF
  (WeasyPrint) come from different engines; showing the PDF itself as preview
  is clumsy on phones.
- **C. Go, PDF drawn in code.** Tiny and fast, but every layout tweak is code.

The user picked A because an exact preview before uploading to bol is the core
of the flow.

## Design

### Screens (mobile-first, also comfortable on desktop)

1. **Home**
   - "Open invoice requests" from bol (order number, date, status). Tap one to
     open the order.
   - Order-number field. Submitting it opens that order. This is the main path
     if consumer requests don't appear in the bol list.
   - Link to History and Settings.
2. **Order overview**: customer (and company, if any), billing address, order
   date, ship date(s), items (picture, name, EAN, qty, price), total.
   Only shipped items count; cancelled items are listed greyed
   out and never invoiced. If some items are still unshipped, show a warning
   ("2 items not shipped yet; they won't be on the invoice") but allow
   continuing. If an invoice already exists for this order, say so and link to
   it instead of offering a new one.
3. **Preview**: the invoice with the number it *will* get, shown with a
   "PREVIEW" watermark. Buttons: Back, Confirm.
4. **Issued invoice**: Download PDF, Print, Upload to bol. Upload sends the
   stored PDF file (never re-rendered) to every shipment of the order (an order shipped in two parcels has two
   shipments), shows progress (bol processes async) and the final status per
   shipment (success / failed / virus-flagged by bol), stored with the invoice
   so it shows in History. Upload is offered while any shipment lacks a
   successful upload; failures can be retried. Only shipments still in progress
   are polled. bol itself refuses a second
   invoice for the same shipment. With `READ_ONLY=true` the button is disabled
   with a note saying why.
5. **History**: list of issued invoices (number, date, order number, customer
   name, total, bol upload status), newest first, with a filter box over those
   stored fields. Tap → issued-invoice screen (re-download / print / upload if
   not yet uploaded).
6. **Settings**: see Customization.

Print = open the stored PDF and trigger the browser's print. On phones this
goes through the OS share/print sheet.

### Rendering

- One function `renderInvoiceHtml(snapshot, settings, invoiceNumber, date)`
  produces the invoice HTML. It is pure: same inputs, same output.
- **Preview** = the real PDF: the server renders it with Chromium (with a
  PREVIEW watermark, otherwise identical) and the browser shows it page by page
  with pdf.js (works on phones, unlike built-in PDF viewers). Preview and saved
  PDF therefore come from the same engine and paginate identically. Cost:
  ~1 s per re-render; acceptable for the one editable field.
- **PDF** = the HTML printed by headless Chromium. One browser process is
  launched at startup and kept; each render opens a fresh page/context with
  JavaScript disabled and all network requests aborted
  (`javaScriptEnabled: false`, `page.route('**/*', r => r.abort())`). Images
  and fonts are inlined as data URIs. Page X of Y via the `page.pdf` footer
  template; table headers repeat via `<thead>`.
- **Snapshot**: when the order overview loads, the app builds an order snapshot
  (bol order data + embedded thumbnails) and keeps it in memory under a random
  id for 30 minutes. Preview and confirm both use that snapshot, so the PDF is
  exactly what was previewed. If it has expired, the app says so and reloads
  the order. Snapshots are never written to disk.

### Confirm (the critical step)

1. Refuse if an invoice already exists for this order.
2. Compute the order's number from the order index (see Order index).
3. Render the PDF outside any transaction and write it to a temp file in
   `/invoices`.
4. In one short SQLite transaction: check the order still has no invoice and
   the number is still free, insert the history row. Then rename the temp
   file to
   `/invoices/<invoice-number>.pdf`.
5. If step 4's check fails (a concurrent confirm), delete the temp file and
   start again at step 1. If rendering fails, nothing was written.

Double-clicks and two open tabs end up with one invoice, thanks to the unique
constraints and the check in step 4. The write lock is only held for
milliseconds.

### Order index (invoice numbers follow the order count)

A handles about 5000 orders a year and only a handful ask for an invoice. The
invoice number is the order's position in its year: the 100th order placed in
2026 gets `2026-0100`, whenever it is invoiced. Cancelled orders count, and so
do orders fulfilled by bol, matching the order count in bol's dashboard.

bol's order list (`GET /retailer/orders`) only reaches back 3 months, so the
app keeps its own index:

- **Sync.** On start, every hour, and before a preview or confirm: for each day from the last synced
  day (minus one) up to today, but at most 90 days back: `GET /retailer/orders`
  with `status=ALL`, `fulfilment-method=ALL`, `latest-change-date=<day>`, all
  pages. Each order's `orderId` and `orderPlacedDateTime` are upserted into
  `order_index`. Every order changes on the day it is placed, so querying
  every day misses none. The first sync records the coverage start (today − 89
  days).
- **Offsets.** For each year that started before the coverage start, Settings
  asks: "Orders in <year> placed before <coverage start>". A reads it once
  from the bol dashboard.
- **Number.** Sequence = offset for the order's year + the order's rank among
  that year's indexed orders, ordered by (placed_at, order_id), years in the
  configured TZ. An order not yet in the index is added from the order data
  it was loaded with.
- **Refusals** (clear Dutch message, nothing issued): the year's offset is
  missing; the order was placed before the coverage start; the sync has a gap
  (the app was off for more than 90 days); the number is already used (e.g.
  after a wrong offset or a format change).
- Numbers are unique per order but not issued in order (order 100 may be
  invoiced after order 150).

### Data (SQLite)

- `invoices`: id, invoice_number (unique), order_number (unique), customer_name,
  total_incl_vat (cents), issued_at. The PDF path is derived from
  invoice_number.
- `bol_uploads`: invoice_id, shipment_id (unique), status, process_id,
  updated_at. One row per shipment.
- `order_index`: order_id (unique), placed_at (UTC ISO), day (local date).
  Every bol order, only these fields (see Order index).
- `meta`: key/value sync state (`last_synced_day`, `coverage_start`).
- `year_offsets`: year (unique), orders_before (number of orders that year
  placed before the index's coverage start).
- `settings`: key/value for user-edited config only (company details, texts,
  colour, font, logo path, number format).
- Thumbnail cache: product images by EAN (product data, not order data), on
  disk under `/data`, to spare bol's rate limits.

Nothing else from the order is stored. Order details live only in the
in-memory snapshot (see Rendering).

### Money

- Amounts are integer cents. bol prices include VAT.
- Per line: line total incl. VAT = unit price × qty.
- Total incl. VAT = sum of line totals. VAT = round(total × 21 / 121).
  Subtotal excl. VAT = total − VAT. Round once on the totals so the invoice
  always adds up.
- Must have unit tests: rounding cases, single/multiple items.

### Invoice content

The current hand-made invoice (seen as a screenshot, not copied) has: company
name as a wordmark, KVK, BTW, IBAN, email, address; customer block with company
name and a "T.a.v." (attention) line for the contact person; date; invoice
number; a table of description / qty / unit price / amount; subtotal, VAT 21%,
total; a "paid" statement; a thank-you line, a closing and a signature name.
It lacks the delivery date and bol order number, and also asks the customer
to pay within 14 days by bank transfer while saying it's already paid. bol
orders are always paid through bol, so the new invoice only says it's paid.
The user wants the new one to look significantly better than the current one.

- Logo (or company name as wordmark when no logo is set); company name,
  address, KVK number, BTW number, IBAN, email; optional extra lines.
- Customer block: an ordered list of whichever fields bol provides, empty ones
  skipped: company name, VAT number, contact name (prefixed "T.a.v." when a
  company name is present), billing address (fall back to the shipping address
  if bol has no separate billing details).
- Invoice number, invoice date (confirm date), delivery date (latest ship date
  of the invoiced items), bol order number.
- Item table: small product picture, name, EAN, quantity, unit price incl. VAT,
  line total (invoiced items, see Order overview). Continues across pages with the table header
  repeated.
- Subtotal excl. VAT; VAT 21%; total incl. VAT.
- Payment status: a configurable line, default "Betaald via bol.com".
- Free texts: header text, thank-you text, closing + signature name, footer
  text; page X of Y.
- Language: Dutch. App UI: Dutch (builder's call; trivial to change).
- Product pictures come from the thumbnail cache (fetched from bol on a miss),
  downscaled to thumbnail size and embedded as data URIs, so stored PDFs never
  depend on remote images and stay under bol's 2 MB limit. If a picture can't
  be fetched, the cell stays empty; it never blocks the invoice.

### Customization (Settings screen)

- Company: name, address, KVK, BTW, IBAN, email, extra lines.
- Logo upload (PNG/JPEG/SVG, ≤ 1 MB). Every upload is rasterized to PNG on
  upload (using the already-running Chromium, no extra image library), so only
  one format is ever rendered and no SVG content reaches the template.
- Font: a small set of bundled fonts, plus optional upload of a TTF/OTF/WOFF2.
  No fonts from the internet.
- Accent colour.
- Texts: header, payment status line, thank-you, closing + signature name,
  footer.
- Invoice numbering: one format string. Literal text is the prefix/suffix;
  placeholders are `{YYYY}`, `{YY}` and `{NUMBER:n}` (zero-padded to n digits).
  Example: `F{YYYY}-{NUMBER:4}` gives `F2026-0100` for the 100th order placed
  in 2026. The year placeholder is required and means the order's year;
  `{NUMBER:n}` is the order's sequence in that year (see Order index). The
  screen shows a live example. Allowed characters in the result: letters,
  digits, `-`, `_`, `/` (`/` is replaced by `-` in the filename).
- Changes only affect invoices issued afterwards; stored PDFs never change.
- A "sample invoice" preview on the settings screen using fake data.

### Security

- bol client id/secret from env vars only. Never stored in the DB, never sent
  to the frontend, never logged. The HTTP client redacts the Authorization
  header in any log or error.
- No host port published in the example compose; app joins the reverse
  proxy's network.
- CSRF protection on all state-changing requests: reject unless
  `Sec-Fetch-Site` is `same-origin` (fall back to an `Origin` host match when
  the header is absent). Needed because the proxy's session cookie would
  otherwise authorize cross-site posts.
- Upload validation (type sniffing, size limits); uploaded files stored under
  generated names, never user-supplied paths. Invoice filenames are built only
  from the formatted invoice number, which is validated to a safe character set.
- Chromium renders only the app's own template, with no JS and no network (see
  Rendering). All customer text is HTML-escaped.
- Container runs as non-root, read-only root filesystem where practical. The
  only outbound traffic is to bol's API and image hosts.
- Security headers (CSP without third-party sources, no-sniff, frame-ancestors
  self).
- Backups: `/data` + `/invoices` is all state. README says so.

### Deployment

- Multi-stage Dockerfile, Playwright Chromium bundled. Image published to
  GHCR by a GitHub Actions workflow on tag.
- Example `docker-compose.yml` with the two volumes, env vars, and an external
  network for the reverse proxy.
- Env vars: `BOL_CLIENT_ID`, `BOL_CLIENT_SECRET`, `READ_ONLY` (default
  `false`; when `true` the bol client refuses every non-GET request, so no
  write endpoint (today: invoice upload) can ever be called; enforced in the
  client, not just the UI), `BOL_DEMO` (default `false`; when `true` use bol's demo environment
  and its demo data), optional `TZ` (default Europe/Amsterdam; used for invoice
  dates and the order's year).

### Development and testing

- Automated tests never call bol: recorded/hand-made fixtures shaped like the
  v10 spec, behind a mock bol client.
- bol's demo environment (`BOL_DEMO=true`) for clicking through the flow.
- Real credentials only with `READ_ONLY=true`: used to read real orders and
  invoice requests, to settle the open item about consumer
  requests. Never an upload during development.
- Unit tests at least for: money/VAT, number formatting, the order index (sync
  window, ranking, year boundary in TZ, offsets, every refusal), the confirm race (two
  concurrent confirms produce one invoice), shipped/cancelled item filtering,
  READ_ONLY blocking uploads.
- `/healthz` endpoint for the container healthcheck: process up and DB
  readable. It does not render anything or call bol.

## Open items (to settle later, not blocking the build)

- **Layout and look**: where each element sits on the page is still to be
  discussed, with mockups. Build a clean, modern default first (clear
  hierarchy, accent colour, generous whitespace). Keep the template easy to
  rearrange.
- **Invoice requests list**: confirm whether consumer requests appear.
- **Corrections**: if an issued invoice is wrong, Dutch practice is a credit
  note plus a new invoice. Not in v1. For now an issued invoice is final.

## Left to the builder

- Backend framework, ORM vs raw SQL, React UI kit, test tooling.
- Exact bol endpoint fields from the OpenAPI spec.
- Default layout and bundled fonts.
