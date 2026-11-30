# UI refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the web app to look C ("Merk") with glass bars, device-controlled dark mode, page transitions and an installable home-screen app, without touching the generated invoice.

**Architecture:** Colours become CSS variables (RGB channels) mapped to Tailwind colour names, so every class follows dark mode. One route table in `web/src/nav.ts` holds each route's tab, level, parent and hero flag. The shell (tab bar, top bar, back link), `theme-color` and transition direction all read it. Transitions use React Router's data router with `viewTransition`. A `router.subscribe` listener sets `data-nav` on `<html>` before each transition, and CSS picks the animation from it.

**Tech Stack:** React 18, React Router 6.30 (data router), Tailwind 3, Vite 6, node:test. No new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-11-30-ui-refresh-design.md` (mockup: `docs/superpowers/specs/2026-11-30-ui-refresh-mockup.html`, look C plus its desktop version, icon 2)

## Global Constraints

- Nothing under `server/` changes: the invoice template, PDF, numbering and routes stay byte-identical. `git diff main -- server` must be empty at the end.
- No new runtime dependencies. No web fonts; the font stays the system stack.
- Dark mode only via `prefers-color-scheme`; no in-app toggle.
- Wide layout from Tailwind `md` (768 px) up; phone layout below.
- 44 px minimum touch targets.
- Cards and grouped lists are opaque; `backdrop-filter` only on the tab bar, nav/top bar, the Settings save bar and the order field over the blue header.
- `prefers-reduced-motion: reduce`: no slide or lift, at most a short fade.
- UI copy stays Dutch and unchanged except the new hint line and back labels from the spec. The `Bol` component stays, but not on white-on-blue text (the hero title).
- Commits: implementers stage only; the controller runs `/simplify` and commits (the repo has a simplify-guard commit hook). Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Nothing private in anything pushed: placeholders only (`example.com`, made-up order numbers).
- Checks per task: `cd web && npm test && npx tsc --noEmit && npm run build` all pass.

## Review Focus

1. **Cold start on a sub-page** (home-screen app reopened on `/factuur/X`, or a pasted link): the back link goes to the fixed parent, with no history needed.
2. **Browser back / swipe back after a push:** plays the back animation, not a second push. Covered by the `direction(..., pop=true)` test in Task 3.
3. **Dark mode on every state:** error, loading, warning notes, chips, inputs, `select`, file inputs and the colour picker stay readable. Covered by the colour-class grep in Task 1 and the dark screenshots in Task 8.
4. **Long content under the bars:** the last list row and the Settings save button can scroll clear of the floating tab bar and home indicator. Covered by the Task 8 screenshots scrolled to the bottom.
5. **Browsers without View Transitions or `backdrop-filter`:** navigation still works instantly and bars stay legible (opaque fallback). Covered by the `@supports` rule in Task 2 and a manual check in Task 8.

---

### Task 1: Theme tokens and dark mode

**Files:**
- Modify: `web/src/index.css`, `web/tailwind.config.js`, `web/index.html` (body classes only), `web/src/uploadStatus.ts`, `web/src/pages/*.tsx`, `web/src/components/PdfView.tsx`, `web/src/App.tsx` (colour classes only)
- Test: `web/test/theme.test.ts`

**Interfaces:**
- Produces: Tailwind colours `bg`, `fg`, `muted`, `card`, `sep`, `tint`, `on-tint`, `ok`, `warn`, `err`, `bol`, `hero-1`, `hero-2`, all defined as `rgb(var(--<name>) / <alpha-value>)`, so `bg-ok/15` works. Component classes: `.btn`, `.btn-primary`, `.btn-secondary`, `.card`, `.group` (opaque grouped list, 22 px radius, inset hairline separators between `.row` children), `.row`, `.chip`, `.field` (pill input), `.note-warn`, `.paper` (PDF page: white, shadow, both themes). Later tasks use only these names.

- [ ] **Step 1: Write the failing test** `web/test/theme.test.ts`:

```ts
test('no hard-coded palette colours left in src', () => {
  // walk web/src/**/*.{ts,tsx}; collect matches of /\b(?:bg|text|border|ring|from|to)-(?:slate|blue|amber|red|green|gray)-\d{2,3}\b/
  assert.deepEqual(hits, []);
});
test('upload status chips use tokens', () => {
  assert.deepEqual(uploadStatus('success'), ['Geüpload', 'bg-ok/15 text-ok']);
  assert.deepEqual(uploadStatus('failed'), ['Mislukt', 'bg-err/15 text-err']);
  assert.deepEqual(uploadStatus('processing'), ['Bezig', 'bg-warn/15 text-warn']);
  assert.deepEqual(uploadStatus('none'), ['Niet geüpload', 'bg-muted/15 text-muted']);
  assert.deepEqual(uploadStatus('weird'), ['weird', 'bg-muted/15 text-muted']);
});
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL (about 61 palette hits, old chip classes).

- [ ] **Step 3: Define tokens** in `index.css` as RGB channel triples on `:root`, dark values under `@media (prefers-color-scheme: dark)`, and `color-scheme: light dark` on `:root`. Set `body` to `bg-bg text-fg` and `-webkit-tap-highlight-color: transparent`. Values:

| token | light | dark |
|---|---|---|
| bg | 244 245 250 | 11 12 20 |
| fg | 11 13 28 | 238 240 251 |
| muted | 97 101 126 | 154 158 184 |
| card | 255 255 255 | 23 25 39 |
| sep | 225 227 236 | 42 45 64 |
| tint | 0 0 200 | 135 150 255 |
| on-tint | 255 255 255 | 11 12 20 |
| ok | 21 128 61 | 74 222 128 |
| warn | 154 91 0 | 255 196 107 |
| err | 200 0 20 | 255 138 133 |
| bol | 0 0 159 | 135 150 255 |
| hero-1 | 0 0 200 | 18 18 154 |
| hero-2 | 0 0 122 | 5 5 46 |

Card shadow (light only): `0 1px 2px rgb(10 15 60 / .06), 0 8px 24px -12px rgb(10 15 60 / .18)`; none in dark. Buttons and fields are pill-shaped (`rounded-full`); `.btn-primary` is `bg-tint text-on-tint`.

- [ ] **Step 4: Replace every palette class** in `src` with the semantic one (`text-slate-600` to `text-muted`, `text-red-700` to `text-err`, amber notes to `.note-warn`, the Settings info box to `bg-tint/10 text-fg`, and so on). Change `uploadStatus.ts` to the values in the test. Change the Home `STATUS` labels so they also carry a class: Open is `bg-tint/12 text-tint`, Uploadfout is `bg-err/15 text-err`. PdfView canvases use `.paper`.

- [ ] **Step 5: Run** `npm test && npx tsc --noEmit && npm run build`. Expected: all pass.

- [ ] **Step 6: Stage** the files (the controller simplifies and commits `feat(web): theme tokens and device dark mode`).

### Task 2: App icon, manifest and home-screen meta

**Files:**
- Create: `web/public/icon.svg`, `web/public/icon-180.png`, `web/public/icon-192.png`, `web/public/icon-512.png`, `web/public/icon-maskable-512.png`, `web/public/favicon-32.png`, `web/public/manifest.webmanifest`
- Modify: `web/index.html`, `README.md` (one short paragraph under Quick start)
- Test: `web/test/manifest.test.ts`

**Interfaces:**
- Produces: `/icon.svg` (used by Task 3's top bar as `<img src="/icon.svg">`).

- [ ] **Step 1: Write the failing test** `web/test/manifest.test.ts`: parse `public/manifest.webmanifest` and assert `name === 'Bolwerken'`, `display === 'standalone'`, `start_url === '/'`; every `icons[].src` file exists in `public/`; there is one icon with `purpose: 'maskable'` and one with `sizes: '512x512'`. Read `index.html` and assert it contains `viewport-fit=cover`, `rel="manifest"` with `crossorigin="use-credentials"`, `rel="apple-touch-icon"` pointing at `/icon-180.png`, `apple-mobile-web-app-capable`, `apple-mobile-web-app-title" content="Bolwerken"`, `apple-mobile-web-app-status-bar-style" content="default"`, and two `theme-color` metas with `media="(prefers-color-scheme: light)"` / `dark`.

- [ ] **Step 2: Run** `npm test`. Expected: FAIL (no manifest).

- [ ] **Step 3: Icon SVG** = icon 2 from the mockup, copied exactly: 120×120 viewBox, rect `rx=27` with a vertical gradient `#3a49ff` to `#0a0aa8`, the white stroked "b" path `M42 28v64h22a20 20 0 0 0 0-40H54V28z` (stroke-width 12), and the green check badge (`#3ddc84` circle r 13 at 86,86, white check). For the PNGs, render the SVG full-bleed without the rounded corners (iOS rounds them itself) using a one-off script with the preinstalled Chromium. The script is not committed. The maskable variant shrinks the glyph into the central 80 % safe zone.

- [ ] **Step 4: Manifest and `index.html`.** Manifest fields: `name`/`short_name` "Bolwerken", `lang` "nl", `display` "standalone", `start_url` "/", `background_color` "#f4f5fa", `theme_color` "#0000c8", plus the icons. `index.html`: drop the `bg-slate-50 text-slate-900` body classes (Task 1 styles `body`), add the metas from the test, `<link rel="icon" href="/icon.svg" type="image/svg+xml">` plus the 32 px PNG fallback. The `theme-color` values are light `#f4f5fa` and dark `#0b0c14`. Add the glass fallback to `index.css`: `@supports not (backdrop-filter: blur(1px))` makes `.glass` 95 % opaque. Define `.glass` here: translucent `bg-card/70`, `backdrop-filter: blur(20px) saturate(180%)` with the `-webkit-` prefix, a 1 px `border-white/40` (dark: `/10`), and an inset top highlight.

- [ ] **Step 5: README.** One paragraph: "On iPhone or iPad, open the app in Safari and choose Share, then Add to Home Screen. The home-screen app keeps its own cookies, so you sign in to your reverse proxy once more inside it."

- [ ] **Step 6: Run** `npm test && npx tsc --noEmit && npm run build`, then check that `dist/manifest.webmanifest` and `dist/icon-180.png` exist. Expected: pass.

- [ ] **Step 7: Stage** (commit `feat(web): app icon, manifest and home-screen meta`).

### Task 3: Route table, data router and shell

**Files:**
- Create: `web/src/nav.ts`, `web/src/components/Shell.tsx` (tab bar, top bar, back link, `theme-color` effect)
- Modify: `web/src/main.tsx`, `web/src/App.tsx`
- Test: `web/test/nav.test.ts`

**Interfaces:**
- Produces, in `nav.ts`:
  - `type Tab = 'start' | 'historie' | 'instellingen'`
  - `type RouteMeta = { path: string; tab: Tab; level: 0 | 1 | 2 | 3; hero?: true; parent?: { label: string; to: (params: Record<string, string | undefined>) => string } }`
  - `const ROUTES: RouteMeta[]`, the single route table:

    | path | tab | level | parent |
    |---|---|---|---|
    | `/` | start | 0 | (none, `hero: true`) |
    | `/bestelling/:orderId` | start | 1 | `Start` to `/` |
    | `/bestelling/:orderId/voorbeeld` | start | 2 | `Bestelling` to `/bestelling/:orderId` |
    | `/factuur/:number` | historie | 3 | `Historie` to `/historie` |
    | `/historie` | historie | 0 | (none) |
    | `/instellingen` | instellingen | 0 | (none) |

  - `metaFor(pathname: string): { meta: RouteMeta; params: Record<string, string | undefined> } | null`, using `matchPath` from `react-router-dom`. Unknown paths return null.
  - `direction(from: RouteMeta | undefined, to: RouteMeta | undefined, pop: boolean): 'push' | 'back' | 'fade'`
  - `TABS: { tab: Tab; label: string; to: string }[]` = Start `/`, Historie `/historie`, Instellingen `/instellingen`.
- Produces, in `Shell.tsx`: `export function Shell({ children }: { children: ReactNode })`, used by `App`, and `export function BackLink()`, which renders nothing on a level-0 route.

- [ ] **Step 1: Write the failing tests** `web/test/nav.test.ts`:

```ts
const m = (p: string) => metaFor(p)!.meta;
test('metaFor matches the table and decodes params', () => {
  assert.equal(m('/').hero, true);
  assert.equal(metaFor('/bestelling/A2K8290LP8/voorbeeld')!.params.orderId, 'A2K8290LP8');
  assert.equal(m('/factuur/2026-0001').tab, 'historie');
  assert.equal(metaFor('/nope'), null);
});
test('back link targets are fixed parents', () => {
  const v = metaFor('/bestelling/A1/voorbeeld')!;
  assert.equal(v.meta.parent!.to(v.params), '/bestelling/A1');
  assert.equal(m('/factuur/X').parent!.to({}), '/historie');
  assert.equal(m('/').parent, undefined);
});
test('direction', () => {
  assert.equal(direction(m('/'), m('/bestelling/A1'), false), 'push');
  assert.equal(direction(m('/bestelling/A1'), m('/bestelling/A1/voorbeeld'), false), 'push');
  assert.equal(direction(m('/bestelling/A1/voorbeeld'), m('/factuur/X'), false), 'push');
  assert.equal(direction(m('/bestelling/A1'), m('/factuur/X'), false), 'push');
  assert.equal(direction(m('/historie'), m('/factuur/X'), false), 'push');
  assert.equal(direction(m('/factuur/X'), m('/historie'), false), 'back');
  assert.equal(direction(m('/bestelling/A1/voorbeeld'), m('/bestelling/A1'), false), 'back');
  assert.equal(direction(m('/'), m('/historie'), false), 'fade');
  assert.equal(direction(m('/factuur/X'), m('/'), false), 'fade');      // tab switch from deep page
  assert.equal(direction(m('/bestelling/A1'), m('/'), true), 'back');   // browser/swipe back
  assert.equal(direction(m('/bestelling/A1'), m('/bestelling/A1'), true), 'back');
  assert.equal(direction(undefined, m('/'), false), 'fade');
});
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL (no `nav.ts`).

- [ ] **Step 3: Implement `nav.ts`.** The direction rule: `pop` gives back. A missing side gives fade. If the tabs differ and `to.level === 0`, fade. Otherwise a higher `to.level` is a push, a lower one is a back, and an equal one is a fade.

- [ ] **Step 4: Data router.** In `main.tsx`, build the router with `createBrowserRouter` from `ROUTES` (elements keyed by path in `App.tsx`; Preview, Invoice, History and Settings stay `lazy`), and render `<RouterProvider>` inside `StrictMode`. Keep the `*` "Pagina niet gevonden." route. `App` becomes the root layout route: config loading, `ConfigContext`, `Suspense`, `<Shell>` and `<Outlet>`. Put the router in `web/src/router.tsx` (exports `router`) so Task 4 can subscribe to it.

- [ ] **Step 5: Shell.**
  - Phone (`md:hidden`): a floating `.glass` pill tab bar fixed at `left/right: 14px` and `bottom: calc(env(safe-area-inset-bottom) + 10px)`. It shows the three tabs with icons, and the active tab comes from `metaFor(pathname).meta.tab`, so Factuur highlights Historie. Main content gets `padding-bottom: calc(env(safe-area-inset-bottom) + 96px)`. On sub-pages (level > 0) there is a sticky `.glass` nav bar at `top: 0` with `padding-top: env(safe-area-inset-top)`, holding `BackLink`.
  - On non-hero pages, main gets `padding-top: env(safe-area-inset-top)`. Inline SVG icons for the tabs: a house, a document, a gear (the mockup's).
  - Wide (`hidden md:flex`): a `.glass` top bar sticky at `top: 0` with `<Link to="/" aria-label="Bolwerken, naar Start"><img src="/icon.svg" width="32" height="32" alt=""></Link>` on the left and a segmented pill control with the three tabs on the right. On a hero route the bar is transparent glass with white content (`bg-white/10 border-white/15 text-white`); elsewhere it is the normal `.glass`. The hero sits behind it: the start page's header starts under the bar.
  - Wide `BackLink` renders as a small `‹ <label>` link above the page title (pages place `<BackLink />` above their `h1`; the phone variant lives in the nav bar, so pages render `<BackLink />` with `className="hidden md:inline-flex"`).
  - Remove the old white header and the text "Start/Historie/Instellingen" links.
  - Main content max width: `max-w-3xl` (Order overrides to `max-w-[900px]` in Task 6).

- [ ] **Step 6: `theme-color` effect** in `Shell`: on every location change, set both `meta[name=theme-color]` contents. On a hero route, use the header colour, light `#0000c8` and dark `#12129a`. Elsewhere, restore the page colours `#f4f5fa` / `#0b0c14`.

- [ ] **Step 7: Run** `npm test && npx tsc --noEmit && npm run build`. Expected: pass.

- [ ] **Step 8: Stage** (commit `feat(web): data router, route table and glass shell`).

### Task 4: Page transitions

**Files:**
- Create: `web/src/transitions.ts`
- Modify: `web/src/router.tsx`, `web/src/index.css`, every `Link`/`navigate` call in `web/src/pages/*.tsx` and `Shell.tsx`
- Test: `web/test/transitions.test.ts`

**Interfaces:**
- Consumes: `metaFor`, `direction` (Task 3), `router` (Task 3).
- Produces: `export function navDirection(currentPath: string, nextPath: string, historyAction: 'POP' | 'PUSH' | 'REPLACE'): 'push' | 'back' | 'fade'` (pure), and `export function installNavDirection(router: { subscribe: Router['subscribe'] }, root: HTMLElement): () => void`.

- [ ] **Step 1: Write the failing tests** `web/test/transitions.test.ts`:
  - `navDirection('/', '/bestelling/A1', 'PUSH') === 'push'`
  - `navDirection('/bestelling/A1', '/', 'POP') === 'back'`
  - `navDirection('/x', '/', 'PUSH') === 'fade'` (unknown route)
  - `installNavDirection` with a fake router whose `subscribe` captures the callback. Calling the callback with `({ historyAction: 'PUSH' }, { viewTransitionOpts: { currentLocation: { pathname: '/historie' }, nextLocation: { pathname: '/factuur/X' } } })` sets `root.dataset.nav === 'push'`. Calling it without `viewTransitionOpts` leaves `dataset.nav` unchanged. Use a plain object `{ dataset: {} }` as `root`.

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement** `transitions.ts`. In `router.tsx`, call `installNavDirection(router, document.documentElement)` right after `createBrowserRouter` and before render, so it runs before RouterProvider's own subscriber starts the view transition.

- [ ] **Step 4: Opt in.** Add `viewTransition` to every in-app `<Link>` and `{ viewTransition: true }` to every `navigate()` call. That covers the Home rows and form, Order's existing-invoice link and "Factuur maken", Preview's "Bevestigen" and "Bestelling opnieuw laden", History rows, BackLink, the tab bar and the top bar.

- [ ] **Step 5: CSS** in `index.css`:
  - The tab bar and the top bar get `view-transition-name: tabbar` / `topbar`, so they stay still. The phone nav bar gets `navbar`.
  - `html[data-nav=push]` on phone (`max-width: 767px`): `::view-transition-new(root)` slides in from `translateX(100%)`; `::view-transition-old(root)` goes to `translateX(-30%)` with `brightness(.85)`. Both take 450 ms `cubic-bezier(.32,.72,0,1)`. `back` is the mirror image. `fade` is a 200 ms crossfade.
  - Wide (`min-width: 768px`), any `data-nav`: old fades out, new fades in from `translateY(12px)`, 250 ms.
  - `@media (prefers-reduced-motion: reduce)`: every `::view-transition-*` gets `animation: none` except a 150 ms fade on `root`.

- [ ] **Step 6: Run** `npm test && npx tsc --noEmit && npm run build`. Expected: pass.

- [ ] **Step 7: Stage** (commit `feat(web): native-feeling page transitions`).

### Task 5: Start page

**Files:**
- Modify: `web/src/pages/Home.tsx`
- Create: `web/src/hint.ts`
- Test: `web/test/hint.test.ts`

**Interfaces:**
- Produces: `export const waitingHint = (n: number): string`.

- [ ] **Step 1: Write the failing test:** `waitingHint(0) === ''`, `waitingHint(1) === '1 bestelling wacht op een factuur'`, `waitingHint(7) === '7 bestellingen wachten op een factuur'`.

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement** `hint.ts`.

- [ ] **Step 4: Layout** (mockup look C):
  - The page breaks out of main's width, so the hero is full-bleed. The hero background is `radial-gradient(120% 90% at 85% 0%, rgb(59 91 255 / .9) 0%, transparent 55%), linear-gradient(160deg, rgb(var(--hero-1)), rgb(var(--hero-2)))`, with white text. Its top padding is `calc(env(safe-area-inset-top) + 24px)` on phone and clears the top bar on wide.
  - Inside the hero, at content width: the large title "Bolwerken" (plain text, no `Bol`; 32 px phone, 40 px wide, bold, `tracking-tight`). Under it the hint line (`waitingHint(list.length)`, only when the list loaded, 75 % opacity). Then the order form as a glass pill field (`bg-white/15`, `border-white/30`, backdrop blur 12 px, white placeholder at 75 %) with a white "Open" pill whose text is hero-blue.
  - The form keeps its `id="order"` input, label (visually hidden `sr-only` "Bestelnummer"), validation and submit behaviour.
  - The sheet: `-mt-6`, `rounded-t-[28px]`, `bg-bg`, at content width. In it: the uppercase section label "Open factuurverzoeken" (13 px, `text-muted`, letter-spaced), a refresh icon button (`aria-label="Vernieuwen"`, 44 px, disabled while loading), then one `.group` with a `.row` per request. Each row shows the order number (semibold, tabular-nums), a meta line (invoice number or request date), the status `.chip` and a chevron.
  - Loading, error and empty texts stay as today, inside the sheet.

- [ ] **Step 5: Run** `npm test && npx tsc --noEmit && npm run build`. Expected: pass.

- [ ] **Step 6: Stage** (commit `feat(web): start page with brand header and sheet`).

### Task 6: Order, Preview and Invoice pages

**Files:**
- Modify: `web/src/pages/Order.tsx`, `web/src/pages/Preview.tsx`, `web/src/pages/Invoice.tsx`, `web/src/components/PdfView.tsx`

**Interfaces:**
- Consumes: `BackLink` (Task 3), the classes from Task 1.

- [ ] **Step 1: Order.**
  - Put `<BackLink className="hidden md:inline-flex" />`, then `h1` "Bestelling {id}" (26 px, tabular-nums).
  - The existing-invoice and unshipped notices use `.note-warn`.
  - Address card and items: one `.group` with thumbnails (50 px, `rounded-xl`, placeholder `bg-sep/60` with no icon).
  - Phone: the total row, then "Factuur maken" as a full-width `.btn-primary`.
  - `md` and up: `grid grid-cols-[1.5fr_1fr] gap-6 max-w-[900px] mx-auto`. Left: address and items. Right: a sticky `.card` summary with Besteld, Referentie, Verzonden, the total and the button. Same conditions as today for showing the button.

- [ ] **Step 2: Preview.** Remove the "Terug" button. Keep "Bevestigen" as a `.btn-primary` and keep "Bestelling opnieuw laden" on the expired screen. Add `BackLink` above the `h1`.

- [ ] **Step 3: Invoice.** Add `BackLink` above the `h1`. The action buttons become pills in one wrapping row, and the upload status uses `.chip` with the `uploadStatus` class.

- [ ] **Step 4: PdfView.** The canvases use `.paper` (white in both themes, `rounded-md`, a soft shadow, no border) on the page background.

- [ ] **Step 5: Run** `npm test && npx tsc --noEmit && npm run build`. Expected: pass.

- [ ] **Step 6: Stage** (commit `feat(web): order, preview and invoice in the new look`).

### Task 7: History and Settings

**Files:**
- Modify: `web/src/pages/History.tsx`, `web/src/pages/Settings.tsx`

- [ ] **Step 1: History.**
  - `h1` "Historie", then a search `.field` with a magnifier icon.
  - Phone: one `.group`, with each invoice as a `.row` (number and date on top, customer name, total and chip).
  - `sm` and up: keep today's column grid (`GRID`), inside one `.card`, with hairline `border-sep` rows and `hover:bg-sep/40`.

- [ ] **Step 2: Settings.**
  - Each `Section` becomes an uppercase section label above a `.group`-style card with inner padding, like iOS Settings.
  - Inputs, textarea and select use `.field`-style rounded inputs with `bg-bg` on the card.
  - The info box is `bg-tint/10`.
  - The save bar becomes a `.glass` pill bar fixed above the tab bar on phone (`bottom: calc(env(safe-area-inset-bottom) + 84px)`), and stays static on `md` and up.
  - The form gets enough bottom padding that the last section and the PDF preview scroll clear of both bars.
  - Behaviour is unchanged.

- [ ] **Step 3: Run** `npm test && npx tsc --noEmit && npm run build`. Expected: pass.

- [ ] **Step 4: Stage** (commit `feat(web): history and settings in the new look`).

### Task 8: Visual verification

**Files:**
- Create (scratch only, not committed): a Playwright script that serves `web/dist` with `/api/*` stubbed by `page.route`.

- [ ] **Step 1: Stub API.**
  - `/api/config`: `{ readOnly: false, demo: true, tz: 'Europe/Amsterdam' }`.
  - The open-requests endpoint: 9 made-up requests, one with `UPLOAD_ERROR`.
  - One order with 2 shipped items, a minimal one-page PDF for the preview and the invoice, 3 history invoices, and settings.
  - Copy the endpoint paths and response shapes from `web/src/api.ts`.

- [ ] **Step 2: Screenshot.** Take Start, Bestelling, Voorbeeld, Factuur, Historie and Instellingen at `devices['iPhone 15']` and at 1280×800, each in `colorScheme: 'light'` and `'dark'`. Phone pages are also taken scrolled to the bottom. Check that nothing is hidden under the tab bar or save bar, all text is readable, the PDF stays white in dark mode, and Factuur highlights Historie.

- [ ] **Step 3: Transition smoke test.** In Chromium, click a Start row and check that `document.documentElement.dataset.nav === 'push'` and the URL changed. Then `page.goBack()` and check `'back'`.

- [ ] **Step 4: Server untouched.** `git diff main -- server` prints nothing.

- [ ] **Step 5: Send** the light and dark phone and desktop screenshots of Start and Bestelling to the user. Ask them to deploy and check on their iPhone that the status bar turns blue on Start and page-coloured on the other pages.
