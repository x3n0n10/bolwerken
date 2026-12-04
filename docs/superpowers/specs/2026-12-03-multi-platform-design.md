# Multiple sales platforms (bol + WooCommerce) — design

Date: 2026-12-03
Status: approved 2026-12-04

## Intent

The user sells on more than one channel. bolwerken today only knows bol. The
second channel is a WooCommerce webshop, for which there are no invoices yet:
when a buyer wants one it is made by hand. The user wants the same flow they
already have for bol: type an order number, check the preview, confirm, then
download or print the PDF. Getting it to the customer stays the user's own job.

A third platform may follow later, so the structure must take one without a
rewrite. The app stays a single-user tool for the user's own business; making it
usable for other sellers is not a goal.

Success: a Woo invoice takes the same under-a-minute flow as a bol one, every
invoice from either channel sits in one history, and adding a third platform is
one new platform module plus one list entry.

## Goals

- WooCommerce as a second platform next to bol, in the same app and database.
- One invoice-number series per platform, told apart by a leading letter
  (e.g. `B2026-0142` for bol, `W2026-0007` for Woo).
- Woo numbering follows the bol idea: the number is the order's position in the
  year, but only **paid** orders count, ranked by **payment date**.
- A platform switch above the order-number field with room for more than two
  platforms; the selected platform's colour drives the accent (bol blue, Woo
  purple).
- History shows invoices from all platforms, each with a badge in its platform's
  colour.

## Non-goals

- Uploading or emailing Woo invoices. The user downloads or prints them.
- A list of open Woo orders or invoice requests (bol keeps its request list).
- Coupons, VAT rates other than 21%, business buyers or reverse charge, buyers
  outside the Netherlands. The user's Woo shop has none of these today.
- Support for a third platform now; only the seam for it.
- Use by other sellers, a rename, or a plug-in system.

## Anti-goals

- Invoice numbers that shift after they are issued. Payment-date ranking exists
  to prevent this (see Numbering).
- Breaking or renumbering existing bol invoices, their PDFs or their upload
  status.
- Two copies of the numbering, indexing or PDF logic, one per platform.

## Constraints

- Dutch VAT: each series must be unbroken in issuance order and no number may
  repeat. Separate per-platform series with distinct prefixes satisfy this.
- The existing invoice numbers and PDF file names stay as they are. The bol
  format is not changed automatically; the user switches it to a `B` prefix in
  Settings when they choose.
- Woo access is read-only (REST API `GET` only); `READ_ONLY` keeps its meaning
  for bol.
- Same stack and conventions as today (Node + `node:sqlite`, Express, React,
  one container). No new runtime dependencies; Woo's REST API is plain HTTPS
  with Basic auth over the store's own URL.
- Nothing from the user's own setup (store URL, keys) goes into the repo; tests
  and docs use `example.com`.

## Approaches

1. **A platform layer inside the one app (chosen).** bol code moves behind a
   small shared interface (fetch an order, feed the numbering index, optional
   upload). Woo gets its own implementation without upload. Tables gain a
   `platform` column; numbering, rendering, history and settings stay shared.
2. **Woo bolted on beside bol.** Separate Woo routes and tables copied from the
   bol ones. Faster to start, but two (later three) copies of the numbering and
   indexing logic, and an awkward combined history.
3. **A second bolwerken instance in "Woo mode".** Least code, but two apps and
   two histories, no shared switch or colour-coded list, so it misses what the
   user asked for.

The user picked 1: it is the only one where the switch, the shared history and
room for more platforms fit naturally, and most of it is moving existing code.

## Decided

### Platforms

- Shared code stops importing from `server/src/bol/`. Order types
  (`OrderData`, `Snapshot`, …) move to a shared module, and each platform module
  supplies what differs: fetching an order, which items are invoiceable, its
  numbering rule (which orders count and their rank time), its invoice texts
  (order-number label, default payment line), and the optional capabilities
  *upload* and *open requests*. Shared code and the web app ask for a
  capability instead of checking for `bol`. Today `invoices.ts` writes
  `bol_uploads` directly in the confirm path; that becomes the bol upload
  capability.
- Platform ids: `bol`, `woo`. A platform is enabled when its credentials are
  configured; at least one must be. bol credentials stop being required on their
  own.
- Woo configuration, in `.env` like bol:

  | Variable | Meaning |
  |---|---|
  | `WOO_URL` | store base URL, e.g. `https://shop.example.com` |
  | `WOO_CONSUMER_KEY` | WooCommerce REST API key (read access) |
  | `WOO_CONSUMER_SECRET` | its secret |

- The server's existing `/api/config` tells the web app which platforms are
  enabled and which capabilities each has. One shared platform list on the web
  side holds, per platform: id, label and colour, as CSS variables next to
  today's `--bol` in `index.css`. bol keeps today's `--bol` blue. Woo uses Woo's brand purple
  (`#7F54B3`; the builder checks the current value against Woo's brand page).

### Numbering

- Each platform has its own number format setting. bol keeps the current format
  as its format. Woo defaults to `W{YYYY}-{NUMBER:4}`. Settings refuses two
  enabled platforms with an identical format; the existing file-stem check at
  confirm time stays as the final guard.
- The order index becomes per platform: the existing `orderIndex.ts` functions
  take a platform, and each platform feeds it (order id, rank time). Coverage
  and offsets stay a bol concern, because only bol limits history to 90 days.
  Woo serves its full history, so its coverage simply starts at a year boundary
  and it needs no offset. Invoices the user made by hand before stay
  outside the app: the W series counts orders as decided, from the start of
  the year. Validation of the per-platform formats extends the
  existing `validateFormat` in `numbering.ts`.
- **bol:** unchanged. Every order placed counts, ranked by placed time, within
  bol's 90-day window and the "orders before coverage" offset.
- **Woo:** an order counts once it is paid: it has a payment date (`date_paid`)
  and its status is not one of the unpaid ones: `pending`, `failed`,
  `cancelled`, `on-hold` (waiting for a bank transfer) or `checkout-draft`. Any
  other status counts, including custom statuses from plugins (e.g. `delivered`)
  and `refunded`. The numbering sync fetches all statuses and applies this rule. Orders are ranked by payment time; the year of the number is
  the payment year in `TZ`. An indexed order is never removed, so a later status
  change cannot shift numbers.
- Before a number is assigned the Woo index is synced, as bol is today, so an
  order paid just before another is indexed before the later one gets a number.

### Woo order numbers

- The user types the order number shown in Woo admin (`#1234`); a leading `#`
  and spaces are ignored. The shop shows Woo's own order ids, so the order is
  fetched by that number. As a guard, the fetched order's `number` must equal
  what was typed; if a numbering plugin is ever added and they differ, the
  lookup refuses instead of invoicing the wrong order. This number is stored,
  indexed and shown on the invoice.

### Woo invoice contents

- Items: Woo line items. Price per line including VAT is the line total plus its
  tax. Refunded quantities (from the order's refunds) are left off, the way bol's
  cancelled items are.
- Shipping: one extra line with shipping total plus shipping tax; hidden when it
  is €0. Its label is the shop's shipping method (`shipping_lines[].method_title`,
  e.g. "DHL (onverzekerd)"), falling back to "Verzendkosten". On the invoice the
  shipping line sits in the totals block below the VAT line, outside the VAT
  calculation: subtotal and VAT cover the products (and any refund line) only,
  and the grand total adds shipping (decided by the user 2026-12-04). A refund
  that covers shipping is shown below the VAT line too, next to the shipping, so
  shipping and its refund both stay outside the VAT.
- Payment line: the Woo payment line setting may contain `{METHOD}`, replaced by
  the order's payment method (`payment_method_title`, e.g. "iDEAL"). The Woo
  default becomes `Betaald via {METHOD}`; without a method title it reads
  "de webshop".
- Delivery date ("Leverdatum"): the latest ship date from the shop's shipment
  tracking (`_wc_shipment_tracking_items[].date_shipped`), falling back to the
  order's completion date.
- Refunds not tied to items (an amount only, or shipping) show as one negative
  line ("Terugbetaling"), so the invoice total still equals what the customer
  paid after refunds.
- VAT: 21% on everything, computed by the existing total-first maths over all
  invoice lines.
- Shipping is the only order-level charge the shop uses. An order with other
  charges (Woo fee lines) or coupons is refused with a clear message instead of
  producing an invoice whose total does not match.
- Invoiceable: any paid order with at least one non-refunded item. Woo has no
  item-level shipping, so unlike bol an unshipped order can be invoiced.

### Web app

- Home: a platform switch (segmented control) above the order-number field,
  built from the platform list and hidden when only one platform is enabled. The
  selected platform's colour drives the accent and is remembered on the device.
  Beyond about four platforms it becomes a dropdown (not built now).
- The switch matches the app's existing style: it is the same pill-shaped
  segmented control as the Weergave (light/dark/system) choice in Settings
  (`Settings.tsx`, `Appearance`). That control moves to a shared component used
  by both, with the track and selected-pill classes as parameters. The tint
  itself follows the platform, so in Settings the selected pill is bol blue or
  Woo purple. On the start page the switch sits on the hero, which already has
  the platform's colour, so there the selected pill is white with
  platform-coloured text, like the Open button beside it.

  ```
  ┌──────────────────────────────┐
  │  [ bol ]  [ Woo ]            │  ← selected one filled in its colour
  │  Bestelnummer  [________] →  │
  └──────────────────────────────┘
  ```

- The bol open-requests list shows only with bol selected.
- History: one list; each row has a badge with the platform letter in its colour.

  ```
  (B) B2026-0142  Customer A  €24,95
  (W) W2026-0007  Customer B  €39,90
  ```

- Invoice page: the upload section shows only for platforms that upload (bol).

## Left to the builder

- The exact platform interface and where shared order types move to (out of
  `server/src/bol/`).
- The database migration: rebuild the tables whose unique keys change
  (`invoices.order_number` becomes unique per platform, `order_index` keyed by
  platform + order id), mark existing rows `bol`, move bol's `meta` keys under
  the platform. Back the database up before migrating.
- Woo sync mechanics. Direction: an hourly
  timer like `OrderSync`, plus the pre-numbering sync, both as one paged query
  with a `modified_after` watermark (not bol's per-day loop; Woo has no 90-day
  limit). Platform syncs run side by side and never block startup.
- Reuse over copies: the Basic-auth, timeout and retry handling in
  `bol/client.ts` moves to a shared HTTP helper both clients use; Woo thumbnails
  come from the line items' `image.src` through the existing download in
  `images.ts`; refunds are only fetched when the order lists any.
- An index on `order_index (platform, day, placed_at)` for the ranking count.
- API route shape for platform-specific calls.
- Per-platform invoice labels ("Bestelnummer bol" today) and payment line
  ("Betaald via bol.com" today).
- What the item-code column shows for Woo (Woo has no EAN by default).
- A fake Woo API next to the fake bol API in `server/test/dev-server.ts`.
