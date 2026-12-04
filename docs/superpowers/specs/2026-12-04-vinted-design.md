# Vinted Pro as a third platform (manual entry) — design

Date: 2026-12-04
Status: draft

## Intent

The user also sells on Vinted Pro and wants invoices for those orders too.
Vinted has an API (Vinted Pro Integrations), but only for allowlisted
businesses; getting allowlisted is too much fuss. So instead of fetching orders,
the user types the order into a form in bolwerken. From there the flow is the
one they already trust: preview, confirm, download or print the PDF.

Success: a Vinted invoice takes a few minutes of typing plus the usual
preview/confirm, gets a date-based number like `V2026-1202001`, and sits in the
same history as bol and Woo invoices.

## Goals

- Vinted as a third platform (`vinted`) next to bol and Woo, with its own
  colour (Vinted teal `#007782` light, a darker teal for dark mode — our call)
  and letter `V`.
- The Vinted tab shows a form instead of the order-number lookup.
- Form fields (our call on the exact set; the user asked for "the fields an
  invoice needs, except product image and product code"):
  - Vinted order number (digits) and order date
  - buyer name, street + house number, postal code, city, country (default NL)
  - one or more lines: title, quantity, price incl. VAT per line total
  - shipping cost incl. VAT (optional, may be 0)
  - payment method (optional, fills `{METHOD}` like Woo)
- VAT fixed at 21%, as with Woo. Shipping is a charge outside the VAT base,
  same as Woo's shipping.
- Invoice number from the order date plus a per-day sequence. Default format
  `V{YYYY}-{MM}{DD}{NUMBER:3}`: the first order of 2026-12-02 is
  `V2026-1202001`, the second `V2026-1202002`. Editable in settings like the
  other platforms.
- A saved invoice is final. There is no edit and no credit-invoice flow;
  corrections happen outside bolwerken.

## Non-goals

- The Vinted Pro Integrations API, webhooks, syncing.
- Product images and product codes on Vinted invoices.
- Editing or crediting an issued invoice.
- A generic "manual platform" for other marketplaces. This can grow from the
  Vinted module later if a fourth platform comes.
- VAT rates other than 21%, business buyers, reverse charge.

## Anti-goals

- An issued invoice number must never change or be reused. Entering an order
  late must not renumber invoices already issued.
- bol and Woo numbering must not change for existing formats.

## Approaches considered

1. **Vinted as a normal platform backed by a local table (picked).** The form
   posts the order to the server, which stores it; the Vinted platform's
   `getOrder` reads it back. Preview, confirm, numbering, PDF and history run
   unchanged. Trade-off: sync and upload are no-ops for Vinted.
2. A separate invoice-from-form flow beside the platforms. Duplicates numbering,
   preview/confirm and history. Rejected: more code, two paths to keep in step.
3. A generic "manual" platform with Vinted as one instance. Rejected: flexibility
   nobody asked for yet.

The user picked 1.

## Design

### Server

- `PLATFORM_IDS` gains `'vinted'`. A `server/src/vinted/` module holds the
  platform, following `woo/platform.ts`.
- New table `vinted_orders (order_id TEXT PRIMARY KEY, data TEXT NOT NULL,
  created_at TEXT NOT NULL)`; `data` is the `OrderData` JSON as entered.
- `POST /api/vinted/orders` validates the form (trust boundary: every field
  type-checked, amounts in whole cents, quantity ≥ 1, at least one line,
  required address fields non-empty, order date a valid past-or-today date) and
  stores it. It does **not** touch `order_index` yet (see numbering). Answers with the order id
  so the web app goes to the normal order view `/bestelling/vinted/<id>`.
- Re-posting an order id that already has an issued invoice is refused (409);
  one without an invoice yet may be overwritten, including its date (our call:
  lets a typo found in the preview be fixed before the number is taken).
  Saved-but-never-invoiced orders are harmless leftovers; no delete route
  (our call).
- The Vinted platform: `labels` = `{ order: 'Bestelnummer Vinted', code: '' }`
  (no code column), `parseOrderId` = digits only, `getOrder` reads the table
  (404 when missing), `thumbnails` returns `{}`, `index.sync` is a no-op,
  `uploads: false`. Items get `quantityShipped = quantity`, `shipDate` = order
  date.
- Enabled by a config flag `VINTED_ENABLED=true` (no credentials needed). The
  "configure at least one platform" check counts it.

### Numbering

- `numbering.ts` gains `{MM}` and `{DD}` placeholders (at most one of each;
  `{DD}` requires `{MM}`).
- When a format contains `{DD}`, the sequence counts orders of the same
  platform on the same **day** instead of the same year. Year offsets do not
  apply to day counting.
- For Vinted, the order enters `order_index` only when its invoice is
  **confirmed** (our call), with `day` = the entered order date and
  `ranked_at` = the confirm time. The preview shows the number it would get
  (issued orders that day + 1); the existing preview/confirm number check
  catches a number that moved in between. So only issued invoices use numbers:
  no gaps from abandoned entries, and nothing already issued ever moves. An
  order confirmed late for an earlier day gets that day's next number.
- Coverage start for Vinted is set at first save (no history to scan).
- `{MM}`/`{DD}` are allowed for every platform (our call: numbering stays one
  generic module). For bol and Woo a day format ranks the indexed orders of
  that day as today's year count does; coverage start still applies.
- Formats without `{MM}`/`{DD}` behave exactly as today.

### Web

- `web/src/platforms.ts` and `appearance.ts` gain the Vinted entry and colours.
- Vinted tab: a form component (new) with an add/remove line list and the
  fields above; amounts typed in euros, sent as cents. On submit it posts and
  navigates to the order view, where the usual preview/confirm happens.
- The invoice layout hides the product-code column when no item has a code.
  `render/template.ts` always renders it today, so this is new (data-driven,
  not Vinted-specific).
- Form inputs reuse the settings page's `Field` / `.field` styling.

## Left to the builder

- Exact form layout and validation messages (Dutch, like the rest of the app).
- How the confirm step inserts the Vinted row into `order_index` with a day
  separate from `ranked_at`, atomically with the invoice row. Reuse
  `upsertOrders` (orderIndex.ts) with an optional day, and extend
  `orderSequence` with a day window rather than adding a second counter; the
  existing `order_index_rank (platform, day, ranked_at)` index covers it.
- Tests: numbering with `{MM}{DD}` (per-day reset, late entry,
  abandoned entry uses no number), form validation,
  refusal to overwrite an invoiced order, platform wiring.
