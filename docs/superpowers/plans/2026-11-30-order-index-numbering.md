# Order-index invoice numbering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The invoice number is the order's position among all bol orders placed in its year (the 100th order of 2026 gets `2026-0100`), replacing the invoice counter.

**Architecture:** A small SQLite index (`order_index`: order id, placed time, local day) is filled by a background sync over bol's order list (3-month window, one query per day). A per-year offset covers orders before the index's coverage start. Numbering ranks the order inside its year and formats it; confirm no longer needs a counter.

**Tech Stack:** Node 26 (TypeScript by type stripping), Express 5, `node:sqlite`, `node:test`, React 18 + Vite.

**Spec:** `docs/superpowers/specs/2026-11-29-bolwerken-design.md`, section "Order index" (plus Confirm, Data, Customization).

## Global Constraints

- Node type stripping: no enums, namespaces or parameter properties; imports end in `.ts`.
- Tests: `cd server && npm test` (node --test) and `npx tsc --noEmit`; web: `cd web && npm test && npx tsc --noEmit -p . && npm run build`. Chromium tests need `LD_LIBRARY_PATH` from the controller.
- The index stores only order id and placed time (plus the derived local day). No customer data.
- User-facing text is Dutch.
- bol list call: `GET /retailer/orders` with query `status=ALL`, `fulfilment-method=ALL`, `latest-change-date=<YYYY-MM-DD>`, `page=<n>`; 50 per page; response `{ orders?: [{ orderId, orderPlacedDateTime, ... }] }`.
- Sync window: from (last synced day − 1) to today, never more than 90 days (today − 89 .. today). First sync: today − 89 .. today and coverage start = today − 89.
- Days are local dates (`YYYY-MM-DD`) in `config.tz`, via `localDate` from `server/src/format.ts`.
- Sequence = offset(year) + rank of the order among indexed orders of that year with day ≥ coverage start, ordered by (placed_at UTC ISO, order_id).
- Do not dispatch subagents. Stage changes; the controller commits (simplify-guard hook).

## Review Focus

- Order placed 31 Dec 23:30 UTC (= 1 Jan local Amsterdam) must count in the new year → Task 1 test `year boundary uses local day`.
- Same `orderPlacedDateTime` with different offsets (`+01:00` vs `Z`) must sort by real instant → Task 1 test `placed_at normalised to UTC`.
- The app was off > 90 days → coverage restarts at today − 89 and that year's offset must be entered again → Task 1 test `gap moves coverage start and clears its offset`.
- bol down during the pre-confirm sync must refuse, not number from a stale index → Task 3 test `sync failure refuses confirm`.
- Format change that makes a new number equal an existing invoice's file stem → Task 3 test `taken number refused`.

---

### Task 1: Order index store and ranking

**Files:**
- Create: `server/src/orderIndex.ts`
- Modify: `server/src/db.ts` (SCHEMA)
- Test: `server/test/orderIndex.test.ts`

**Interfaces:**
- Produces:
  - SCHEMA: `order_index(order_id TEXT PRIMARY KEY, placed_at TEXT NOT NULL, day TEXT NOT NULL)`, index on `day`; `year_offsets(year INTEGER PRIMARY KEY, orders_before INTEGER NOT NULL)`; `meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)`; `DROP TABLE IF EXISTS counters`.
  - `addDays(day: string, n: number): string`
  - `upsertOrders(db: Db, orders: { orderId: string; placedAt: string }[], tz: string): void` — stores `new Date(placedAt).toISOString()` and `localDate(placedAt, tz)`.
  - `daysToSync(db: Db, today: string): string[]` — ascending.
  - `markSynced(db: Db, today: string): void` — sets meta `last_synced_day`; sets `coverage_start` = today − 89 when unset; on a gap (previous `last_synced_day` < today − 90, i.e. day today − 89 − 1 was never queried) moves `coverage_start` to today − 89 and deletes the `year_offsets` row for that day's year.
  - `numberingState(db: Db): { coverageStart: string | null; offsetYear: number | null; offset: number | null }` — `offsetYear` = year of coverage start unless coverage start is `YYYY-01-01` (then null).
  - `setOffset(db: Db, year: number, ordersBefore: number): void`
  - `orderSequence(db: Db, orderId: string): { year: number; sequence: number }` — the order must already be indexed.
  - Errors: `IndexNotReadyError` (no coverage start yet), `OrderTooOldError` (day < coverage start), `OffsetMissingError` (`year` field; offset needed but absent), `OrderNotIndexedError`.

- [ ] **Step 1: Write the failing tests** in `server/test/orderIndex.test.ts` (use `openDb(':memory:')`, tz `Europe/Amsterdam`):
  - `addDays crosses month and year`: `addDays('2026-03-01', -1) === '2026-02-28'`, `addDays('2026-12-31', 1) === '2027-01-01'`.
  - `first sync covers 90 days`: `daysToSync(db, '2026-11-30')` has length 90, first `'2026-09-02'`, last `'2026-11-30'`; after `markSynced(db,'2026-11-30')`, `numberingState` → `{ coverageStart: '2026-09-02', offsetYear: 2026, offset: null }`.
  - `later sync resumes one day back`: after `markSynced(db,'2026-11-30')`, `daysToSync(db,'2026-12-02')` deep-equals `['2026-11-29','2026-11-30','2026-12-01','2026-12-02']`.
  - `gap moves coverage start and clears its offset`: `markSynced(db,'2026-01-10')` → coverage `'2025-10-13'`; `setOffset(db, 2026, 5)`; `markSynced(db,'2026-06-01')` → coverage `'2026-03-04'`, `offsetYear` 2026, offset null. A non-gap resync (`markSynced(db,'2026-06-02')`) keeps coverage `'2026-03-04'`.
  - `year boundary uses local day`: upsert `{orderId:'A', placedAt:'2026-12-31T23:30:00Z'}` → its year is 2027 in `orderSequence`.
  - `placed_at normalised to UTC`: orders `B` at `'2026-11-01T10:30:00+01:00'` and `C` at `'2026-11-01T10:00:00Z'`: C ranks after B.
  - `sequence = offset + rank`: coverage `'2026-09-02'` (via `markSynced(db,'2026-11-30')`), `setOffset(db,2026,87)`, three orders in Sept/Oct → third gets `{year:2026, sequence:90}`; ties on placed_at ordered by order_id.
  - `refusals`: no markSynced → `IndexNotReadyError`; order dated `'2026-08-31T12:00:00Z'` → `OrderTooOldError`; offset absent → `OffsetMissingError` with `year === 2026`; unknown id → `OrderNotIndexedError`; coverage `'2027-01-01'`-style start needs no offset (`markSynced(db,'2027-03-31')` gives coverage `'2027-01-01'`, offsetYear null, an order in Feb 2027 ranks from 1).
- [ ] **Step 2: Run** `cd server && node --test test/orderIndex.test.ts` — FAIL (module missing).
- [ ] **Step 3: Implement** schema changes and `server/src/orderIndex.ts`. Rank query: `SELECT COUNT(*) FROM order_index WHERE substr(day,1,4)=? AND day>=? AND (placed_at < ? OR (placed_at = ? AND order_id <= ?))`. `addDays` via `Date.UTC`.
- [ ] **Step 4: Run** the test file and the full suite — PASS (the old `counters` users still compile until Task 3; do not touch them here).
- [ ] **Step 5: Stage** `git add server/src/orderIndex.ts server/src/db.ts server/test/orderIndex.test.ts`.

### Task 2: bol order list and the sync service

**Files:**
- Modify: `server/src/bol/api.ts` (new method)
- Create: `server/src/orderSync.ts`
- Modify: `server/src/index.ts` (start it), `server/src/app.ts` (`Services.orderSync`), `server/test/dev-server.ts` (serve `GET /retailer/orders`)
- Test: `server/test/orderSync.test.ts`, `server/test/bol-api.test.ts`

**Interfaces:**
- Consumes: Task 1 `daysToSync`, `markSynced`, `upsertOrders`.
- Produces:
  - `BolApi.listOrdersChangedOn(day: string): Promise<{ orderId: string; placedAt: string }[]>` — pages until a page has < 50 orders or none; stops at 100 pages with a `console.warn`.
  - `class OrderSync { constructor(o: { db: Db; api: Pick<BolApi,'listOrdersChangedOn'>; tz: string }); sync(now?: Date): Promise<void>; start(): void; stop(): void }` — `sync` reuses an in-flight promise; queries days sequentially, upserts each day, then `markSynced(today)`; a failure rejects and does NOT mark synced. `start()` runs `sync()` now and every hour (`setInterval(...).unref()`), logging failures as `order sync: <message>`.
  - `Services` gains `orderSync: Pick<OrderSync, 'sync'>`.

- [ ] **Step 1: Write failing tests**:
  - bol-api: `listOrdersChangedOn sends status/fulfilment/day and pages`: fake client returns 50 orders on page 1, 3 on page 2 → 53 results; query of first call deep-equals `{ status:'ALL', 'fulfilment-method':'ALL', 'latest-change-date':'2026-11-30', page:'1' }`; empty `{}` response → `[]`.
  - orderSync: `first sync queries 90 days then marks synced` (fake api records days; 90 calls; `numberingState(db).coverageStart === '2026-09-02'` for `now = 2026-11-30T12:00:00Z`); `failure does not mark synced` (api throws on one day → `sync()` rejects, `coverageStart` still null); `concurrent sync calls share one run` (two `sync()` calls → days queried once each).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**; wire `new OrderSync({ db, api, tz: config.tz })` in `index.ts` (call `start()`, `stop()` on shutdown) and pass it to `createApp`. Update every `createApp`/`Services` construction in tests with `orderSync: { sync: async () => {} }`. dev-server: answer `/retailer/orders` from its existing fake orders.
- [ ] **Step 4: Run** full server suite and `npx tsc --noEmit` — PASS.
- [ ] **Step 5: Stage** the files above.

### Task 3: Number invoices from the index

**Files:**
- Modify: `server/src/numbering.ts`, `server/src/invoices.ts`, `server/src/http/errors.ts`, `server/src/routes/invoices.ts` (deps only if needed)
- Test: `server/test/numbering.test.ts`, `server/test/invoices.test.ts`

**Interfaces:**
- Consumes: Task 1 `upsertOrders`, `orderSequence`, errors; Task 2 `Services.orderSync`.
- Produces:
  - `formatInvoiceNumber(format: string, sequence: number, year: number): string`.
  - `parseFormat` requires exactly one year placeholder: error `'Het formaat moet een jaartal ({YYYY} of {YY}) bevatten.'`.
  - Removed: `counterScope`, `peekNextNumber`, `wouldCollide`, `setNextValue`, `validateNext`, `parseInvoiceNumber` (and its `compile` helper if unused).
  - `InvoiceDeps` gains `orderSync`. New `InvoiceNumberTakenError` (number or its file stem already used by another invoice).
  - `invoiceNumberFor(deps, snap): Promise<string>` (internal): `await deps.orderSync.sync()`, `upsertOrders(db, [{ orderId: snap.orderId, placedAt: snap.orderDate }], tz)`, `orderSequence`, `formatInvoiceNumber`.
  - Error mapping (all 409 unless noted): `IndexNotReadyError` → `'De bestellingen worden nog opgehaald bij bol, probeer het zo opnieuw'` (503); `OrderTooOldError` → `'Deze bestelling is van vóór de periode die de app kent; het nummer kan niet bepaald worden'`; `OffsetMissingError` → ``Vul bij Instellingen in hoeveel bestellingen er in ${year} waren vóór de app begon te tellen``; `InvoiceNumberTakenError` → `'Dit factuurnummer is al gebruikt; controleer het aantal bestellingen of het nummerformaat bij Instellingen'`. `InvoiceFileExistsError` message drops "of het volgende nummer".

- [ ] **Step 1: Update tests**:
  - numbering: `formatInvoiceNumber(F, 1, 2026) === 'F2026-0001'`, `('{YY}{NUMBER:4}', 17, 2026) === '260017'`; `validateFormat('INV-{NUMBER:5}')` returns the year error; delete counter/parse tests.
  - invoices: replace counter setup with an index (helper seeds `markSynced` + `setOffset` + `upsertOrders`); `confirm numbers by order position` (offset 99, order is 1st indexed of 2026 → `'2026-0100'`); `preview shows the same number and writes nothing`; `missing offset refuses with 409` and no invoice row; `sync failure refuses confirm` (`orderSync.sync` rejects with `BolError(503,…)` → 502, no row); `taken number refused` (existing invoice `2026-0100` for another order → 409); keep the double-confirm race test (one invoice) and the year-rollover test rewritten as `order placed 2026-12-31T23:30Z numbered in 2027`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Confirm: compute number once (outside the transaction), refuse if final file exists, render, then in the transaction re-check order not invoiced and no invoice with the same `fileStem` → insert. Drop the 3-attempt counter loop.
- [ ] **Step 4: Run** full suite + tsc — PASS.
- [ ] **Step 5: Stage.**

### Task 4: Settings: offset instead of next number

**Files:**
- Modify: `server/src/routes/settings.ts`, `web/src/api.ts`, `web/src/pages/Settings.tsx`
- Test: `server/test/settings.test.ts`

**Interfaces:**
- Consumes: Task 1 `numberingState`, `setOffset`; Task 3 `formatInvoiceNumber`.
- Produces:
  - `GET /api/settings` → `{ settings, fonts, numbering: { coverageStart, offsetYear, offset } }` (no `next`).
  - `PUT /api/settings` accepts `ordersBefore` (safe integer ≥ 0; error `'Het aantal bestellingen moet een geheel getal vanaf 0 zijn.'`), saved with `setOffset` for `offsetYear` in the same transaction as the settings; 400 `'Er hoeft nu geen aantal ingevuld te worden'` when `offsetYear` is null. `nextNumber` is gone.
  - `GET /api/settings/number-example?format=` → `{ formatted }` for sequence 100 in the current local year. The sample preview uses the same example number.
  - Web: number field replaced by `Bestellingen in {offsetYear} geplaatst vóór {formatDate(coverageStart)}` (numeric input, hint `Zie het bol-dashboard.`) when `offsetYear` is set; when `coverageStart` is null show `De app haalt de bestellingen nog op bij bol.`; example line reads `Voorbeeld (100e bestelling): <number>`.

- [ ] **Step 1: Update tests**: GET returns `numbering`; PUT `{ordersBefore: 87}` stores it (state offset 87); PUT `{ordersBefore: -1}` → 400; PUT `ordersBefore` with no offsetYear → 400; number-example for `'F{YYYY}-{NUMBER:4}'` → `F<current year>-0100`; format without year → 400.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** server and web.
- [ ] **Step 4: Run** server suite + tsc, web tests + tsc + build — PASS.
- [ ] **Step 5: Stage**; also update README if it mentions the "next number" setting.
