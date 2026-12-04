# Multiple sales platforms (bol + WooCommerce) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add WooCommerce as a second platform next to bol, with one invoice series per platform, a colour-coded platform switch and a shared history.

**Architecture:** bol code moves behind a small `Platform` interface (`server/src/platforms.ts`); shared order types leave `server/src/bol/`. The order index, settings and invoices gain a platform dimension through one SQLite migration. Woo is a second `Platform` with its own read-only client. The web app reads enabled platforms from `/api/config`, themes itself by a `data-platform` attribute and reuses the Weergave segmented control for the switch.

**Tech Stack:** Node 26 (`node:sqlite`, `node:test`, type stripping), Express 5, React + react-router data router, Tailwind, Playwright-rendered PDFs. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-multi-platform-design.md`

## Global Constraints

- No new runtime or dev dependencies.
- Platform ids: `bol`, `woo`. Labels: `bol`, `Woo`. Letters: `B`, `W`.
- Woo colour `#7F54B3` (rgb `127 84 179`); bol keeps today's tokens.
- Default number formats: bol keeps the stored `numberFormat` (default `{YYYY}-{NUMBER:4}`); Woo `W{YYYY}-{NUMBER:4}`.
- Woo counts an order when `date_paid_gmt` is set and status is `processing`, `completed` or `refunded`; ranked by `date_paid_gmt`; year = payment year in `TZ`.
- All money is integer cents including 21% VAT (`money.ts`); round only on totals.
- All user-facing text is Dutch; errors go through `http/errors.ts`.
- Nothing from the user's setup in code, tests, fixtures or docs: use `https://shop.example.com`, invented customers ("Jan Jansen"), invented order numbers.
- Woo access is `GET` only. `READ_ONLY` keeps meaning "bol never writes".
- Invoice-content code stays isolated (`server/src/invoiceLines.ts` and the platform's mapping): the user will revisit which elements appear on the invoice.
- Commits: the repo's simplify-guard hook requires `/simplify` on the staged diff before each commit.

## Review Focus

1. **Upgrading a database from today's version**: existing invoices, numbers, PDF downloads and upload statuses survive unchanged and become `bol`. Test in Task 3.
2. **A Woo order paid late** (on-hold for a week, then paid after later orders were invoiced): it gets the next position by payment time; already-issued W numbers do not move. Test in Task 7.
3. **Messy order-number input**: `#1234`, ` 1234 `, `abc`, an unknown number, an unpaid order each give a clear Dutch message, never a 500. Test in Task 6.
4. **Woo down or wrong API keys**: lookups say so in Dutch, bol keeps working, startup does not fail on a failed Woo sync. Tests in Tasks 6 and 7.
5. **A saved platform that is no longer configured** (device remembers `woo`, Woo env vars removed): the app falls back to the first enabled platform. Test in Task 8.

---

### Task 1: Shared order types, `code` instead of `ean`, thumbnails per order item

Pure refactor; bol behaviour unchanged.

**Files:**
- Create: `server/src/orders.ts` (types moved from `server/src/bol/types.ts`, which keeps only the bol-only `InvoiceRequest`; also `invoiceableItems`, `shipDates`, `latestShipDate` moved from `bol/api.ts`, since both platforms use them)
- Modify: every importer of `bol/types.ts` (`invoices.ts`, `snapshots.ts`, `sampleSnapshot.ts`, `render/template.ts`, `money.ts`, `bol/api.ts`, `routes/*`, `web/src/api.ts`, `web/src/pages/Order.tsx`, tests)
- Modify: `server/src/routes/orders.ts:34`, `server/src/render/template.ts:42-47`, `web/src/pages/Order.tsx:55-61`
- Test: `server/test/snapshots.test.ts`, `server/test/template.test.ts`, existing suites

**Interfaces:**
- Produces (in `server/src/orders.ts`):
  - `type PlatformId = 'bol' | 'woo'`
  - `interface OrderItem` as today with `ean` renamed to `code: string`
  - `interface OrderData` as today plus `platform: PlatformId` and `rankedAt: string` (ISO; the numbering rank time: bol = placed time)
  - `interface Snapshot extends OrderData { id; createdAt; thumbnails: Record<string /* orderItemId */, string /* data URI */> }`
  - `Customer` unchanged.
  - `invoiceableItems(o: OrderData): OrderItem[]` (items with `quantityShipped > 0`; for Woo that is "not refunded"), `shipDates`, `latestShipDate` — unchanged bodies.

- [ ] **Step 1:** Update `template.test.ts` and `snapshots.test.ts` fixtures to the new shapes (`code`, `platform: 'bol'`, `rankedAt`, thumbnails keyed by `orderItemId`); add `test('thumbnail is looked up by order item id')` asserting a snapshot with `thumbnails: { OI1: 'data:image/png;base64,AA' }` renders that `<img>` on the row of item `OI1`.
- [ ] **Step 2:** Run `cd server && npm test` — expect type/assertion failures.
- [ ] **Step 3:** Move the types, rename `ean`→`code` everywhere (the bol mapping sets `code: product.ean`), set `platform: 'bol'` and `rankedAt: orderPlacedDateTime` in `BolApi.getOrder`. In `routes/orders.ts` build thumbnails keyed by `orderItemId` from `thumbs.getMany(items.map(i => i.code))`. Template and Order page read `thumbnails[item.orderItemId]`.
- [ ] **Step 4:** `cd server && npm test && npx tsc` and `cd web && npm test && npx tsc` — all pass.
- [ ] **Step 5:** Commit `refactor: shared order types; item code and per-item thumbnails`.

### Task 2: Invoice lines beyond items, per-platform labels

**Files:**
- Create: `server/src/invoiceLines.ts`
- Modify: `server/src/orders.ts`, `server/src/money.ts`, `server/src/render/template.ts`, `server/src/invoices.ts:91` (stored total), `server/src/sampleSnapshot.ts`
- Test: `server/test/money.test.ts`, `server/test/template.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces:
  - `OrderData.charges: { label: string; amount: Cents }[]` — order-level lines incl. VAT; negative = refund. bol: `[]`.
  - `invoiceTotals(items: Item[], charges: { amount: Cents }[] = [])` in `money.ts` — VAT over items + charges, same total-first rounding.
  - `InvoiceInput.labels: { order: string; code: string }` in `template.ts`; meta row uses `labels.order` (today `'Bestelnummer bol'`), table header uses `labels.code` (today `'EAN'`).
  - `invoiceLines.ts` exports `chargeRows(charges)` (the only place charge rows are rendered) so invoice-content changes stay in one file.

- [ ] **Step 1:** Tests:
  - `money.test.ts` `test('charges count toward total and VAT')`: items totalling 2495 + charge 495 → `{ total: 2990, vat: 519, subtotal: 2471 }`; a charge of −500 → total 1995.
  - `template.test.ts` `test('charge rows follow the items')`: charges `[{ label: 'Verzendkosten', amount: 495 }]` → a row containing `Verzendkosten` and `€ 4,95` after the last item row, and the grand total includes it.
  - `template.test.ts` `test('labels come from the platform')`: `labels: { order: 'Bestelnummer webshop', code: 'Artikelcode' }` appear; `Bestelnummer bol` does not.
- [ ] **Step 2:** Run `cd server && node --test test/money.test.ts test/template.test.ts` — FAIL.
- [ ] **Step 3:** Implement. Charge rows: empty thumb/code/qty/price cells, label in the article cell, amount in the total cell. Callers pass `snap.charges` to `invoiceTotals` (template totals and the stored `total_incl_vat` in `confirm`). Until Task 4, `renderPdf` passes the bol labels `{ order: 'Bestelnummer bol', code: 'EAN' }`.
- [ ] **Step 4:** `cd server && npm test` — PASS.
- [ ] **Step 5:** Commit `feat: order-level invoice lines and per-platform invoice labels`.

### Task 3: Database migration and a per-platform order index

**Files:**
- Modify: `server/src/db.ts` (schema, `openDb`, `InvoiceRow`, `findInvoiceByOrder`)
- Modify: `server/src/orderIndex.ts` (generic index only)
- Create: `server/src/bol/sync.ts` (bol's 90-day window: `daysToSync`, `markSynced`, `processableOrders`, moved from `orderIndex.ts`)
- Modify: `server/src/orderSync.ts`, `server/src/invoices.ts:58-63`, `server/src/routes/orders.ts:24`, `server/src/routes/settings.ts`, `server/src/http/errors.ts`
- Test: `server/test/db.test.ts`, `server/test/orderIndex.test.ts`, `server/test/orderSync.test.ts`, `server/test/invoices.test.ts`

**Interfaces:**
- Consumes: `PlatformId`.
- Produces:
  - Schema: `invoices(..., platform TEXT NOT NULL, UNIQUE(platform, order_number))` (invoice_number stays globally UNIQUE); `order_index(platform, order_id, ranked_at, day, PRIMARY KEY(platform, order_id))` + index `(platform, day, ranked_at)`; `year_offsets(platform, year, orders_before, PRIMARY KEY(platform, year))`; meta rows stored as `<platform>:<key>` (so today's `last_synced_day`/`coverage_start` become `bol:last_synced_day`/`bol:coverage_start`); only `getMeta`/`setMeta` know this.
  - `InvoiceRow.platform: PlatformId`; `findInvoiceByOrder(db, platform, orderNumber)`.
  - `orderIndex.ts`: the existing private `getMeta`/`setMeta`, exported and given a platform: `getMeta(db, platform, key)`, `setMeta(db, platform, key, value)`, `upsertOrders(db, platform, orders: { orderId: string; rankedAt: string }[], tz)`, `numberingState(db, platform)`, `setOffset(db, platform, year, n)`, `orderSequence(db, platform, orderId)`, `setCoverageStart(db, platform, day)` (no-op when already set). Error classes unchanged.
  - `OrderSync` constructor becomes `new OrderSync(run: (now: Date) => Promise<void>)`; `sync()`, `start()`, `stop()` unchanged. bol's run lives in `bol/sync.ts` as `bolIndexRun({ db, api, tz })`.

- [ ] **Step 1:** Tests:
  - `db.test.ts` `test('upgrades a database from before platforms')`: create a file DB with today's `SCHEMA` (copy it verbatim into the test as `V1_SCHEMA`), insert an invoice `2026-0001` for order `1000001` with a `bol_uploads` row `success`, two `order_index` rows, a `year_offsets` row, meta `last_synced_day`/`coverage_start`; `openDb` it; assert the invoice has `platform = 'bol'` and the same number, `listInvoices` still reports `uploadStatus: 'success'`, `orderSequence(db, 'bol', …)` gives the same sequence as before, meta reads via `getMeta(db, 'bol', 'coverage_start')`, and a backup file `bolwerken.db.pre-platforms` exists next to it.
  - `db.test.ts` `test('same order number on two platforms')`: invoices for `('bol','1000001')` and `('woo','1000001')` both insert; `findInvoiceByOrder` returns each by platform.
  - `orderIndex.test.ts`: existing tests pass `'bol'`; add `test('platforms are counted separately')`: two bol and one woo order on the same day → woo order has sequence 1.
- [ ] **Step 2:** Run `cd server && node --test test/db.test.ts test/orderIndex.test.ts` — FAIL.
- [ ] **Step 3:** Implement the migration in `openDb`: if table `invoices` exists without a `platform` column, first `VACUUM INTO '<db path>.pre-platforms'` (skip for `:memory:`), then in one `transaction`: rebuild `invoices`, `order_index` (copy `placed_at` into `ranked_at`) and `year_offsets` with `platform = 'bol'`, rename meta keys. Then run `SCHEMA` (new shape) as today. Keep `bol_uploads` as is (its rows keep pointing at the same invoice ids). Generic index functions get the platform argument; window functions move to `bol/sync.ts` using `getMeta/setMeta(db, 'bol', …)`. Make `IndexNotReadyError`'s message platform-neutral: `'De bestellingen worden nog opgehaald, probeer het zo opnieuw'`.
- [ ] **Step 4:** `cd server && npm test && npx tsc` — PASS.
- [ ] **Step 5:** Commit `feat: per-platform invoices and order index, with migration`.

### Task 4: Platform interface, bol as the first platform, platform-aware routes

**Files:**
- Create: `server/src/platforms.ts`, `server/src/bol/platform.ts`
- Modify: `server/src/app.ts`, `server/src/index.ts`, `server/src/config.ts`, `server/src/routes/orders.ts`, `server/src/routes/invoices.ts`, `server/src/invoices.ts`, `server/src/uploads.ts`, `server/src/http/errors.ts`, `server/test/dev-server.ts`
- Test: `server/test/config.test.ts`, `server/test/invoices.test.ts`, `server/test/uploads.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces (`server/src/platforms.ts`):
  ```ts
  export interface Platform {
    id: PlatformId;
    labels: { order: string; code: string };          // bol: 'Bestelnummer bol', 'EAN'
    parseOrderId(input: string): string | null;        // normalised id, or null = invalid
    getOrder(orderId: string): Promise<OrderData>;
    thumbnails(order: OrderData): Promise<Record<string, string>>; // by orderItemId
    index: Pick<OrderSync, 'sync'>;                    // run before numbering
    uploads: boolean;                                  // bol true: open-requests list + upload to the platform
  }
  export type Platforms = Partial<Record<PlatformId, Platform>>;
  export class PlatformDisabledError extends Error {}
  export function platformOf(platforms: Platforms, id: string): Platform; // throws PlatformDisabledError
  ```
  - `Services` gains `platforms: Platforms`; `orderSync` leaves `Services` (it lives on the platform as `index`).
  - Routes: `GET /api/:platform/orders/:orderId` replaces `GET /api/orders/:orderId` (same response shape plus `order.platform` and the platform's `labels`, so the web app never hard-codes them). `GET /api/requests` stays bol's and answers 404 `Niet gevonden` when bol is not enabled.
  - `GET /api/config` adds `platforms: { id: PlatformId; uploads: boolean }[]` in list order bol, woo.
  - `GET /api/invoices` rows and `GET /api/invoices/:number` include `platform`; `requested` is only computed for platforms with `uploads`.
  - `Config`: `bol: { clientId; clientSecret } | null` replaces `bolClientId/bolClientSecret`; `loadConfig` throws `'Configure at least one platform (BOL_CLIENT_ID/BOL_CLIENT_SECRET or WOO_URL/WOO_CONSUMER_KEY/WOO_CONSUMER_SECRET)'` when none is set, and `'Set both BOL_CLIENT_ID and BOL_CLIENT_SECRET'` when only one is. (Woo fields are added in Task 7.)

- [ ] **Step 1:** Tests:
  - `config.test.ts`: `test('bol credentials are optional when another platform is set')` is written in Task 7; here `test('no platform configured is refused')` and `test('half a bol credential is refused')`.
  - `invoices.test.ts`: switch order lookups to `/api/bol/orders/:id`; add `test('unknown platform in the URL gives 404')` (`/api/acme/orders/1000001` → 404 `{ error: 'Onbekend platform' }`) and `test('config lists enabled platforms')`.
  - `uploads.test.ts` `test('upload is refused for a platform without upload')`: an invoice row with `platform = 'woo'` → `startUpload` rejects with `NoInvoiceRequestError`.
- [ ] **Step 2:** Run `cd server && npm test` — FAIL.
- [ ] **Step 3:** Implement `bol/platform.ts` (`createBolPlatform({ db, api, thumbs, tz }): Platform`) wrapping `BolApi`, `ORDER_ID_RE`/`normalizeOrderId` and an `OrderSync(bolIndexRun(...))`. `invoiceNumberFor` uses `platformOf(deps.platforms, snap.platform)`: `await p.index.sync()`, `upsertOrders(db, snap.platform, [{ orderId, rankedAt: snap.rankedAt }], tz)`, `orderSequence(db, snap.platform, …)`. `confirm` stores `platform` and passes the platform's `labels` to the renderer. `index.ts` builds the registry from config, starts each platform's `index`, stops them on shutdown. Map `PlatformDisabledError` → 404 `Onbekend platform`.
- [ ] **Step 4:** `cd server && npm test && npx tsc`; start `node server/test/dev-server.ts` and `curl -s localhost:3000/api/config` shows bol in `platforms`.
- [ ] **Step 5:** Commit `feat: platform interface with bol as the first platform`.

### Task 5: Per-platform number format and payment line

**Files:**
- Modify: `server/src/db.ts` (`Settings`, `DEFAULTS`, `getSettings`), `server/src/routes/settings.ts`, `server/src/invoices.ts`, `server/src/render/template.ts` (`texts`), `web/src/pages/Settings.tsx`, `web/src/api.ts`
- Test: `server/test/settings.test.ts`, `server/test/db.test.ts`

**Interfaces:**
- Consumes: Task 4 (`Platforms`, `/api/config.platforms`).
- Produces:
  - `Settings.platforms: Record<PlatformId, { numberFormat: string; paymentLine: string }>`; top-level `numberFormat` and `paymentLine` are removed. Defaults: `bol: { '{YYYY}-{NUMBER:4}', 'Betaald via bol.com' }`, `woo: { 'W{YYYY}-{NUMBER:4}', 'Betaald via de webshop' }`.
  - `getSettings` maps stored legacy keys `numberFormat`/`paymentLine` onto `platforms.bol` when no `platforms` key is stored.
  - `PUT /api/settings` accepts `platforms: Partial<Record<PlatformId, { numberFormat?: string; paymentLine?: string }>>`; each format checked with `validateFormat`; two platforms with an identical format → 400 `'Elk platform heeft een eigen nummerformaat nodig'`.
  - `numbering` in the settings view becomes `Record<PlatformId, ReturnType<typeof numberingState>>`; `ordersBefore` + `offsetYear` gain a `platform` field.
  - `renderInvoiceHtml` takes the payment line from `settings.platforms[snapshot.platform].paymentLine`; sample preview uses bol.

- [ ] **Step 1:** Tests:
  - `db.test.ts` `test('legacy number format and payment line become bol settings')`: stored `numberFormat: 'F{YYYY}-{NUMBER:5}'`, `paymentLine: 'x'` → `getSettings(db).platforms.bol` equals both; `platforms.woo` is the default.
  - `settings.test.ts` `test('identical formats are refused')` and `test('woo format is saved and used')`.
- [ ] **Step 2:** Run `cd server && node --test test/settings.test.ts test/db.test.ts` — FAIL.
- [ ] **Step 3:** Implement server side; on the Settings page, the "Factuurnummer" section shows one format field (with live example) and one payment-line field per enabled platform, headed by the platform label; the orders-before field stays under bol.
- [ ] **Step 4:** `cd server && npm test`; `cd web && npm test && npx tsc && npm run build` — PASS.
- [ ] **Step 5:** Commit `feat: number format and payment line per platform`.

### Task 6: Woo client and order mapping

**Files:**
- Create: `server/src/http/fetch.ts` (shared retry/timeout/Basic-auth helpers lifted from `bol/client.ts`)
- Modify: `server/src/bol/client.ts` (use the helpers; behaviour unchanged)
- Create: `server/src/woo/client.ts`, `server/src/woo/api.ts`
- Create: `server/test/fixtures/woo-order.json`, `woo-order-refunded.json`, `woo-refunds.json`, `woo-order-fee.json` (invented data, `shop.example.com`)
- Modify: `server/src/http/errors.ts`
- Test: `server/test/woo-api.test.ts`, `server/test/bol-client.test.ts` (unchanged, must stay green)

**Interfaces:**
- Produces:
  - `http/fetch.ts`: `basicAuth(user: string, pass: string): string`; `sendWithRetry(fetchFn, url, init, { idempotent: boolean; sleep: (ms) => Promise<void>; onUnreachable: () => Error }): Promise<Response>` (30 s timeout, 3 tries for idempotent, 1 otherwise — today's `#send`).
  - `woo/client.ts`: `class WooError extends Error { status: number }` — the HTTP status the API answers with and a Dutch message, used for every Woo failure (client and mapping), so `http/errors.ts` needs one line: `WooError` → `send(e.status, e.message)`. `class WooClient { constructor(o: { url: string; key: string; secret: string; fetch?; sleep?; log? }); getJson<T>(path: string, query?: Record<string, string>): Promise<{ json: T; totalPages: number }> }` — base `${url}/wp-json/wc/v3`, Basic auth, `X-WP-TotalPages` header. Errors: network → 502 `'De webshop is niet bereikbaar'`; 401/403 → 502 `'De webshop weigert de API-sleutels'`; 404 → 404 `'Bestelling niet gevonden in de webshop'`; other → 502 `'De webshop gaf een fout (<status>)'`.
  - `woo/api.ts`:
    - `normalizeWooOrderId(input: string): string | null` — bol's `normalizeOrderId` (strips whitespace) plus one leading `#`; must match `/^\d{1,10}$/`.
    - `class WooApi { constructor(client: WooClient, tz: string); getOrder(id: string): Promise<OrderData>; listPaidOrdersModifiedAfter(isoUtc: string): Promise<{ orderId: string; rankedAt: string }[]> }`.
  - Mapping rules for `getOrder` (all Woo field names live in `woo/api.ts`):
    - `GET /orders/{id}`; refuse with `WooError(409, 'Dit bestelnummer hoort bij een andere bestelling in de webshop')` unless `number === id`; `WooError(409, 'Deze bestelling is nog niet betaald')` unless paid per Global Constraints; `WooError(422, 'Deze bestelling heeft extra kosten of een kortingscode; die kan bolwerken nog niet op een factuur zetten')` if `fee_lines` or `coupon_lines` is non-empty.
    - `rankedAt` = `date_paid_gmt + 'Z'` (Woo's `_gmt` fields carry no zone); `orderDate` = `date_created_gmt + 'Z'`.
    - Customer from `billing` (`first_name last_name`, `company`, `address_1 address_2`, `postcode`, `city`, `country`).
    - Item: `orderItemId = String(line.id)`, `code` = `global_unique_id` if set else `sku`, `title = name`, `totalPrice = round((total + total_tax) × 100)`, `unitPrice = round(totalPrice / quantity)`. Without coupons and with whole-cent prices including VAT this divides evenly, so `isDiscounted` stays false; test it with quantity 3 at €24,95 (`totalPrice` 7485 → `unitPrice` 2495, not discounted).
    - Refunds: only when `refunds` is non-empty, `GET /orders/{id}/refunds`; refunded quantity per item from refund line items' `quantity` (negative) matched through meta `_refunded_item_id`; `quantityCancelled = refunded`, `quantityShipped = quantity − refunded`.
    - `charges`: shipping `{ label: 'Verzendkosten', amount: round((shipping_total + shipping_tax) × 100) }` when > 0; refund remainder `{ label: 'Terugbetaling', amount: −(totalRefunded − removedItemValue) }` when ≥ 1 cent, where `totalRefunded = Σ |refunds[].total| × 100` and `removedItemValue` = value of the dropped quantities as `shippedLineTotal` computes it.
    - `shipmentIds: []`; every item's `shipDate` = local date of `date_completed_gmt` when set.
  - `listPaidOrdersModifiedAfter`: `GET /orders` with `modified_after`, `dates_are_gmt=true`, `status=processing,completed,refunded`, `per_page=100`, `page` until `totalPages`; keeps rows with `date_paid_gmt`.

- [ ] **Step 1:** `woo-api.test.ts` (fake client returning fixtures):
  - `test('maps a paid order with shipping')`: items, customer, `charges: [{ label: 'Verzendkosten', amount: 495 }]`, `rankedAt` ends in `Z`, `platform: 'woo'`.
  - `test('refunded item is left off and an amount-only refund becomes a line')`: one of two units refunded plus €2,00 extra → `quantityShipped: 1` and `charges` contains `{ label: 'Terugbetaling', amount: -200 }`; `invoiceTotals` equals order total minus all refunds.
  - `test('refunds are not fetched when there are none')`: the fake client records no `/refunds` call.
  - `test('order number input')`: `normalizeWooOrderId('#1234 ')` → `'1234'`, `' 12 34'` → `'1234'`, `'abc'` → `null`, `'##1'` → `null`.
  - `test('unpaid, fee and mismatched orders are refused')`: `status: 'on-hold'` → `WooError` 409 with the unpaid message; fixture with `fee_lines` → 422; `number: '9999'` for id `1234` → 409 with the mismatch message.
  - `test('client errors are Dutch')`: 401 → `WooError` 502 `'De webshop weigert de API-sleutels'`; fetch throws → 502 `'De webshop is niet bereikbaar'`; 404 → 404.
  - `test('paid order list pages through results')`: `totalPages: 2` → both pages read, unpaid rows skipped.
- [ ] **Step 2:** `cd server && node --test test/woo-api.test.ts` — FAIL.
- [ ] **Step 3:** Implement `http/fetch.ts`, switch `BolClient` to it, implement `woo/client.ts` and `woo/api.ts`, map the errors.
- [ ] **Step 4:** `cd server && npm test && npx tsc` — PASS (bol client tests unchanged).
- [ ] **Step 5:** Commit `feat: read-only WooCommerce client and order mapping`.

### Task 7: Woo platform: index sync, thumbnails, configuration

**Files:**
- Create: `server/src/woo/platform.ts`
- Modify: `server/src/images.ts` (`get(key, url?)`), `server/src/bol/platform.ts` (caller), `server/src/config.ts`, `server/src/index.ts`, `server/test/dev-server.ts` (fake Woo), `.env.example`, `README.md`
- Test: `server/test/woo-platform.test.ts`, `server/test/images.test.ts`, `server/test/config.test.ts`

**Interfaces:**
- Consumes: Tasks 3, 4, 6.
- Produces:
  - `Config.woo: { url: string; key: string; secret: string } | null` from `WOO_URL`, `WOO_CONSUMER_KEY`, `WOO_CONSUMER_SECRET` (all three or none; `WOO_URL` must be `https://`, except `http://localhost` for the dev server).
  - `ThumbnailCache.get(key: string, url?: string)`: key must match `/^[A-Za-z0-9-]{1,64}$/`; with `url` given the resolver is skipped. bol passes the EAN; Woo passes `woo-p<product_id>` and the line item's `image.src`.
  - `createWooPlatform({ db, api, thumbs, tz, now? }): Platform` with `labels: { order: 'Bestelnummer webshop', code: 'Artikelcode' }`, `uploads: false`, `parseOrderId = normalizeWooOrderId`.
  - Woo index run: on first run `setCoverageStart(db, 'woo', '<previous year>-01-01')` and use that day as watermark; each run calls `listPaidOrdersModifiedAfter(watermark − 1 hour)`, `upsertOrders(db, 'woo', …)`, then stores `woo:modified_watermark` = run start (UTC ISO). Hourly via `OrderSync.start()`, never blocking startup; a failed run logs and leaves the watermark.
- [ ] **Step 1:** Tests:
  - `woo-platform.test.ts` `test('late payment gets the next number and issued numbers stay')`: orders A (paid 1 Dec) and B (paid 3 Dec) indexed; B confirmed as `W2026-0002`; order C created 30 Nov but paid 5 Dec is synced → `orderSequence(db,'woo','C')` is 3 and B is still 2.
  - `woo-platform.test.ts` `test('first sync covers from January last year')`: fake now 2026-12-04 → first `modified_after` is `2025-01-01T…`; `numberingState(db,'woo').offsetYear` is `null`.
  - `woo-platform.test.ts` `test('failed sync does not move the watermark')`.
  - `images.test.ts` `test('explicit url skips the resolver')` and `test('unsafe key is refused')` (`'../x'` → `null`).
  - `config.test.ts` `test('woo alone is a valid configuration')`, `test('partial woo settings are refused')`, `test('woo url must be https')`.
- [ ] **Step 2:** `cd server && npm test` — FAIL.
- [ ] **Step 3:** Implement; register Woo in `index.ts` when configured; add a fixture-backed fake Woo to `dev-server.ts` (orders `1001` paid with shipping, `1002` with a partial refund, `1003` on-hold) enabled by default; document the three variables in `README.md`'s table and `.env.example` (`WOO_URL=https://shop.example.com`).
- [ ] **Step 4:** `cd server && npm test && npx tsc`; dev server: `curl -s localhost:3000/api/woo/orders/1001` returns an order with a `Verzendkosten` charge.
- [ ] **Step 5:** Commit `feat: WooCommerce platform with paid-order numbering`.

### Task 8: Web: platform list, theming, shared segmented control, switch and routes

**Files:**
- Create: `web/src/platforms.ts`, `web/src/components/Segmented.tsx`
- Modify: `web/src/index.css`, `web/tailwind.config.js`, `web/src/appearance.ts` (`themeColor`), `web/src/components/Shell.tsx`, `web/src/pages/Settings.tsx` (`Appearance` uses `Segmented`), `web/src/pages/Home.tsx`, `web/src/nav.ts`, `web/src/router.tsx`, `web/src/api.ts`, `web/src/tz.ts` (`Config.platforms`), `web/public/theme.js` (apply saved platform before first paint, like the theme)
- Test: `web/test/platforms.test.ts`, `web/test/theme.test.ts`, `web/test/nav.test.ts`, `web/test/api.test.ts`

**Interfaces:**
- Consumes: `/api/config.platforms`, `GET /api/:platform/orders/:id`.
- Produces:
  - `platforms.ts`: `PLATFORMS: { id: PlatformId; label: string; letter: string }[]` (bol `B`, Woo `W`); `readPlatform(enabled: PlatformId[], storage?): PlatformId` (saved choice if enabled, else first enabled); `savePlatform(id, storage?)`; `applyPlatform(id, root?)` sets `root.dataset.platform`; `usePlatformTheme(id: PlatformId | undefined)` hook: applies `id` while mounted, restores the saved choice on unmount.
  - CSS: `:root[data-platform=woo]` (light and both dark blocks) overrides `--tint`, `--hero-1`, `--hero-2` and a new `--hero-glow` (today's hard-coded `59 91 255` in `.hero` becomes `rgb(var(--hero-glow) / .9)`). Light: tint `127 84 179`, hero-1 `127 84 179`, hero-2 `74 42 117`, glow `176 128 236`. Dark: tint `190 160 240`, hero-1 `86 52 130`, hero-2 `34 18 56`, glow `150 100 220`. New colour token `woo` = `127 84 179` (dark `190 160 240`) next to `bol`.
  - `themeColor(scheme, hero, platform: PlatformId = 'bol')`: Woo hero → light `#7f54b3`, dark `#563482`.
  - `Segmented<T extends string>({ label, options: [T, string][], value, onChange, track, selected }: { …; track: string; selected: string })` — today's `Appearance` markup; `track` = classes of the outer pill, `selected` = classes of the selected button. Settings: `track="bg-bg"`, `selected="bg-tint text-on-tint"`. Home (on the hero, which already carries the platform colour): `track="border border-white/30 bg-white/15"`, `selected="bg-white text-hero-1"` — the same look as the Open button next to it.
  - Routes: `/bestelling/:platform/:orderId` and `/bestelling/:platform/:orderId/voorbeeld`; `orderPath(platform, id)`, `previewPath(platform, id, snapshotId)`; `getOrder(platform, id)` in `api.ts` uses the platform's normaliser via `/api/${platform}/orders/${id}` (server normalises; the client only trims).
  - Home: the switch shows when more than one platform is enabled; the requests section shows only when the selected platform has `uploads`; input placeholder `Bestelnummer` (bol) / `Bestelnummer (#1234)` (Woo).
- [ ] **Step 1:** Tests:
  - `platforms.test.ts` `test('saved platform that is not enabled falls back to the first enabled')`: storage `woo`, enabled `['bol']` → `'bol'`; storage throws → first enabled.
  - `platforms.test.ts` `test('applyPlatform sets data-platform')`.
  - `theme.test.ts` `test('woo hero status bar colour')`: `themeColor('light', true, 'woo')` → `'#7f54b3'`; bol values unchanged.
  - `nav.test.ts`: `orderPath('woo','1234')` → `'/bestelling/woo/1234'`; `metaFor('/bestelling/woo/1234/voorbeeld')` resolves the preview route.
- [ ] **Step 2:** `cd web && npm test` — FAIL.
- [ ] **Step 3:** Implement; Order and Preview pages call `usePlatformTheme(params.platform)`.
- [ ] **Step 4:** `cd web && npm test && npx tsc && npm run build`; with the dev server, open `/` in Playwright at 390×844, switch to Woo: the hero turns purple, the requests list disappears, `#1001` opens the Woo order (screenshot for the user at deviceScaleFactor 2, light and dark).
- [ ] **Step 5:** Commit `feat(web): platform switch and per-platform colours`.

### Task 9: Web: history badges, invoice and order pages per platform

**Files:**
- Modify: `web/src/pages/History.tsx`, `web/src/pages/Invoice.tsx`, `web/src/pages/Order.tsx`, `web/src/api.ts`
- Test: `web/test/platforms.test.ts`

**Interfaces:**
- Consumes: `InvoiceListItem.platform`, `InvoiceDetail.platform`, `Config.platforms[].uploads`, `PLATFORMS`, `usePlatformTheme`.
- Produces:
  - `PLATFORMS` entries gain `badge: string` (`bg-bol/15 text-bol` / `bg-woo/15 text-woo`).
  - History: each row starts with a `chip` badge (letter, `aria-label` = platform label); search also matches the platform label; the Status column shows `—` for platforms without `uploads`.
  - Invoice page: `usePlatformTheme(inv.platform)`; upload button, upload notes and upload status render only when the platform has `uploads`.
  - Order page: item code line uses `labels.code` from the order response; the "bol is druk" loading text shows only on bol routes, `Laden…` otherwise; charges are listed under the items with their amounts.
- [ ] **Step 1:** `platforms.test.ts` `test('every platform has a letter and badge')`: each `PLATFORMS` entry has a one-letter `letter` and a `badge` naming its own colour token.
- [ ] **Step 2:** `cd web && npm test` — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `cd web && npm test && npx tsc && npm run build`; dev server: confirm a Woo invoice and a bol invoice, then screenshot History (390 px and 1024 px) showing both badges, and a Woo invoice page with no upload button.
- [ ] **Step 5:** Commit `feat(web): platform badges in history; upload only where supported`.
