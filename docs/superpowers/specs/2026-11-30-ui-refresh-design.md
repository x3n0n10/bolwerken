# UI refresh — design

Date: 2026-11-30
Status: draft, awaiting approval
Builds on: `2026-11-29-bolwerken-design.md` (screen behaviour stays as described there)

## Intent

The web app works, but it looks like a generic Tailwind template: white header
with text links, slate cards, one blue button style, no dark mode. The user
wants it to look and feel like a well-made 2026 Apple-platform app. It is used
mostly on Apple devices:

- iPhone: as a home-screen app (standalone, no Safari chrome)
- Mac: as a normal browser tab
- iPad: sometimes, either way

The chosen direction ("C · Merk", picked from live mockups) has a little
identity of its own. A deep bol-blue header on the start page holds the order
field, the content slides up over it as a sheet, the bars are frosted glass, and
everything follows the device's light/dark setting. App icon: a heavy lowercase
white "b" with a small green check, on a bol-blue gradient squircle.

Success: on an iPhone home screen it opens like an app (own icon, no browser
bar, content clear of the notch and home indicator), it follows dark mode, and
moving between pages has motion that feels native. On the Mac it looks just as
good in a wide window.

## Goals

- Device-controlled dark mode everywhere (no in-app toggle).
- Look C on every page, phone and wide layouts.
- Phone (< 768 px): floating glass tab bar at the bottom (Start, Historie,
  Instellingen). Sub-pages (Bestelling, Voorbeeld, Factuur) get a glass nav bar
  at the top with a back button.
- Wide (≥ 768 px, Mac and iPad landscape/portrait): glass bar at the top with
  the app icon on the left (no "Bolwerken" text, the icon links to Start) and a
  segmented control for the three sections. Over the blue start header the bar
  is see-through with white content; on other pages it turns light/dark glass.
- Page transitions: drill-down on phone slides in from the right (back
  reverses it); switching tabs crossfades; on wide screens a short fade-and-lift.
- Installable home-screen app: web app manifest, apple-touch-icon, standalone
  display, safe-area handling, status bar that matches the page.
- New app icon (see Intent) as favicon, apple-touch-icon and manifest icons.

## Non-goals

- No changes to the generated invoice: its HTML template, the PDF, its fonts and
  colours, numbering, anything under `server/src/render` or the invoice routes.
  The user was explicit about this.
- No new features, no behaviour changes, no copy changes beyond what the new
  layout needs (e.g. the start-header hint line).
- No offline mode or service worker. The app needs bol and its own server
  anyway.
- No separate dark-mode app icon. iOS cannot take a dark variant for a
  home-screen web app; it applies its own dark/tinted treatment.

## Anti-goals (would make it a failure even if it works)

- The invoice preview turning dark. The PDF is a white paper page and stays one
  in dark mode, shown on its own surface.
- Motion that slows the user down or plays when the OS has Reduce Motion on.
- Glass that hurts legibility. Text on glass must keep normal contrast in both
  themes; when in doubt, make the glass more opaque.
- Looking like a web page in a phone frame: content hidden under the notch or
  home indicator, rubber-band white bands, or double headers.
- A heavy dependency added just for animation.

## Constraints

- Stack stays: React 18, React Router 6, Tailwind 3, Vite 6. Font stays the
  system font (SF on Apple devices); no web fonts. The server's CSP
  (`server/src/http/security.ts`) allows only same-origin resources, so
  everything new (manifest, icons) is served from the web build.
- The app sits behind an authenticating reverse proxy. The manifest link needs
  `crossorigin="use-credentials"` or the proxy may block the manifest fetch.
  iOS keeps a separate cookie store for home-screen apps, so the user logs in to
  the proxy once inside the installed app. Mention this in the README.
- 44 px minimum touch targets, as today.
- The `Bol` component (brand-blue "bol" in UI text) stays.
- Safari 18+ / iOS 18+ is the main target; other current browsers must work, but
  may skip transitions or glass.

## Mockup

`2026-11-30-ui-refresh-mockup.html` (next to this doc) is the approved mockup.
Open it in a browser. Look C ("Merk") and its desktop version are the
reference, and icon 2 is the app icon. Looks A and B and icons 1 and 3 were
rejected. The order data in it is made up. Where this doc and the mockup
disagree, this doc wins. Known gaps in the mockup: the desktop order view lacks
the back link above the title, and the Systeem/Licht/Donker switch only
controls the mockup page (the app has no theme toggle).

## Approaches considered (page transitions)

1. **View Transitions API through React Router's data router (picked).** Switch
   `BrowserRouter` to `createBrowserRouter` and use the `viewTransition` flag on
   links and `navigate()`. CSS decides the animation per direction. No new
   dependency, native-quality animation in Safari 18+, and browsers without
   support just navigate.
2. **framer-motion `AnimatePresence`.** Works everywhere and gives exit
   animations, but adds a ~30 kB dependency and needs every page wrapped. Ruled
   out by the "no heavy dependency" anti-goal.
3. **CSS enter animation on a keyed route wrapper.** Smallest change, but there
   is no exit animation and no direction, so it does not feel like an iOS push.

## Design decisions

### Theme

- Colours become CSS custom properties in `web/src/index.css`, with light values
  on `:root` and dark values under `@media (prefers-color-scheme: dark)`.
  Tailwind's colour names map to them (`bg`, `fg`, `muted`, `card`, `sep`,
  `tint`, `on-tint`, `ok`, `warn`, `err` and their tinted backgrounds), so pages
  use semantic classes, not `slate-*`. This includes the status chip classes in
  `web/src/uploadStatus.ts` and the Start page's status map, so chips follow
  dark mode everywhere.
- `color-scheme: light dark` so form controls, scrollbars and date pickers
  follow.
- Palette, from the approved mockup: light background `#f4f5fa`, cards white
  with a soft shadow, tint bol blue `#0000c8`. Dark background `#0b0c14`, cards
  `#171927`, tint `#8796ff` (bol blue is unreadable on dark). Header gradient:
  `#0000c8` to `#00007a` (light) and `#12129a` to `#05052e` (dark), with a soft
  lighter glow top-right.
- Shapes: grouped lists with 22 px radius and inset hairline separators (like
  iOS Settings), pill-shaped buttons and fields, status as small coloured chips.

### Glass

- `backdrop-filter: blur() saturate()` on the tab bar, nav bars and the wide
  top bar, with a translucent fill plus a thin light border and top highlight.
- Cards and grouped lists are opaque and never get `backdrop-filter`. The only
  other glass element is the order field over the blue header.
- Fallback where `backdrop-filter` is unsupported: the same fill, more opaque.

### Shell

- Phone: glass tab bar floats above the bottom safe area, and page content gets
  bottom padding so the last item can scroll clear of it. The tab bar stays
  visible on all pages, like iOS apps with tab bars.
- Sub-pages on phone: glass nav bar pinned to the top (below the status bar)
  with "‹ Terug" or the parent's name, and the page title.
- Wide: glass top bar as in Goals. Content max width about 720 px (start, lists,
  settings) and 900 px (order two-column).

### Navigation model (my calls)

- No per-tab stacks. A tab or segment always goes to that section's root.
- Active tab by route: Start for `/` and `/bestelling/*`; Historie for
  `/historie` and `/factuur/*`; Instellingen for `/instellingen`.
- The back control goes to a fixed parent, not history back. This avoids
  landing on a used-up preview after "Bevestigen" and works on a cold start.
  Bestelling goes back to Start, Voorbeeld to its Bestelling, and Factuur to
  Historie. The label is the parent's name ("‹ Start", "‹ Bestelling",
  "‹ Historie"). It plays the back animation.
- Phone shows the back control in the glass nav bar. Wide screens show the
  same control as a small link above the page title. Voorbeeld's own "Terug"
  button does the same thing, so it goes. "Bestelling opnieuw laden" on the
  expired screen stays.
- Per-route facts (tab, parent, back label, title, whether it has the blue
  hero) live in one place: each route object's `handle`. The tab bar, top bar,
  back control, `theme-color` and transition direction all read it through
  `useMatches()`. No component keeps its own list of routes.
- Transition direction is derived from that metadata (see Transitions).

### Pages

- **Start:** blue header with large title "Bolwerken", a hint line
  "N bestellingen wachten op een factuur" (hidden while loading or on error;
  singular "1 bestelling wacht op een factuur"; none when 0) and the order field
  (pill input with an "Open" button). Below, the sheet: section label
  "Open factuurverzoeken" with a refresh icon button, then a grouped list. Each
  row: order number, requested date or invoice number, status chip
  (Open / Uploadfout), chevron.
- **Bestelling:** large title, existing-invoice and not-shipped notices as
  tinted notes, address card, items as a grouped list with thumbnails, total,
  "Factuur maken" as a full-width pill on phone. Wide: two columns, left address
  and items, right a summary card (dates, total, button).
- **Voorbeeld / Factuur:** actions as pills at the top; the PDF pages as white
  paper with a shadow on the page background, in both themes. The upload status
  chip uses the new chip style.
- **Historie:** pill search field; phone: grouped list rows; wide: the existing
  column layout inside one card with hairline rows.
- **Instellingen:** sections as grouped cards with section labels above them,
  as in iOS Settings. The save bar becomes a glass bar; on phone it sits just
  above the tab bar.
- Loading and error states keep today's texts, restyled.

### Transitions

- Push: going to a route whose parent chain contains the current route (Start
  to Bestelling, Bestelling to Voorbeeld or to Factuur through the
  existing-invoice link, Voorbeeld to Factuur, a history row to Factuur). The
  new page slides in from the right, and the old one moves 30 % left and dims.
- Back: going to an ancestor route (the back control, "Bestelling opnieuw
  laden"), plus browser back and swipe back. It reverses the push.
- Anything else, such as tab or segment switches, crossfades.
- Wide screens: all navigations use a 250 ms fade with a 12 px lift.
- Tab bar and top bar stay still during transitions (own
  `view-transition-name`).
- `prefers-reduced-motion: reduce`: no slide or lift, at most a short fade.

### Home-screen app

- `web/public/manifest.webmanifest`: name "Bolwerken", `display: standalone`,
  `start_url: /`, background and theme colours, icons 192, 512 and a 512
  maskable.
- `index.html`: `viewport-fit=cover`, apple-touch-icon (180 px),
  `apple-mobile-web-app-capable`, `apple-mobile-web-app-title`, favicon (SVG
  plus a 32 px PNG), `theme-color` per colour scheme.
- Status bar: `apple-mobile-web-app-status-bar-style` stays `default` so iOS
  picks readable status-bar text. The app sets `theme-color` per route: header
  blue on Start, page background elsewhere. Whether iOS standalone follows a
  `theme-color` change after launch is not certain. Build this first and have
  the user check it on their iPhone early. Fallback (my call): one fixed
  status-bar colour, the page background. Start then shows a page-coloured band
  above the blue header. `black-translucent` is ruled out because its status-bar
  text is always white and unreadable on light pages.
- Icon source is one SVG committed in `web/public/`; the PNGs are rendered from
  it once and committed.

## Left to the builder

- Exact component split (e.g. a `TabBar`, `NavBar`, `TopBar`, `Group`/`Row`
  primitives) and how the existing `.btn`/`.card` classes are replaced.
- How to tell push from back for the transition direction (e.g. a flag set on
  `popstate`, or comparing route depth).
- Exact blur, opacity and shadow values, within the mockup's look.
- How the icon PNGs are rendered (e.g. a one-off script using the preinstalled
  Chromium). The script does not need to be committed.
- Verification: typecheck, build, existing tests, and screenshots of each page
  at iPhone and desktop sizes in light and dark, with the API stubbed.
