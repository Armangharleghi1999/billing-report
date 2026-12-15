# Banknote redesign: implementation plan

Branch: `feature/ui-redesign`, made from `origin/develop` (which already includes rules-v2).
Source of truth: the signed-off pack in `design-packs/`:

- `banknote.html` (desktop web)
- `banknote-phone.html` (phone browser)
- `banknote-ios.html` (iPhone and widgets)
- `banknote-system.html` (tokens, type, marks, words, motion, SwiftUI mapping)

Agreed on 15 Dec 2026:

- iPhone gets a tab bar: Pots, To review, Settings.
- Pull to refresh replaces the Refresh button.
- New Lock Screen widgets.
- No small pot notes on iPhone.
- Pots beyond the fifth reuse the colours with a dashed outline.
- The motion timings as proposed.
- **New:** drag to reorder pots, described below.

Answers given before the unattended run:

- **Commits:** one commit per finished step, pushed to `origin/feature/ui-redesign`. No pull request.
- **iOS:** write it in full but unbuilt; you build it in Xcode and I fix any failures.
- **Test data:** synthetic data, plus a throwaway read-only copy of `spending.db` in the temp folder for checks at real volume. The copy is deleted at the end.
- **Schema changes:** additive only, if any turn out to be needed.

## Ground rules

1. **Your data is never touched.**
   - Nothing here reads or writes `data/spending.db` or anything else under `data/`.
   - The Docker container on `localhost:8000` stays as it is: no rebuild, no restart.
   - The Vite dev server's default proxy goes to that container, so testing uses a separate sandbox (step 0).
2. **No schema changes are expected.**
   - Pot order is already stored (`pots.sort_order`, `PUT /api/pot-order`), so drag to reorder is front-end work only.
   - If a screen turns out to need new stored data, it is additive only: a new table or a nullable column. No existing rows change, and tests cover it. Each case is listed under "Backend changes" below.
3. **Every current feature stays.**
   - Pages are restyled and reorganised as the pack shows; nothing is dropped.
   - API calls keep their current shape.
4. **Words follow the system page.**
   - Use In, Out, Left, Saved, Over budget, Ahead of the month, On pace, To review, Asked every time, Apple Pay tap, Pending.
   - The name stays Pots.

## 0. Sandbox and safety

- **Sandbox backend:**
  - Runs from the scratchpad on port 8100, with these environment variables:
    - `DATABASE_URL` pointing at a scratch file
    - `SYNC_ENABLED=false`
    - `LUNCHFLOW_API_KEY=` (empty)
    - `DEVICE_AUTH_ENABLED=false`
  - The environment variables take precedence over `backend/.env`, so there is no Lunch Flow sync and no real keys are used.
  - The start script refuses to run if the database path resolves to anything under `data/`.
- **Synthetic data:**
  - `scripts/sandbox_seed.py` builds a dev-only database from synthetic data that matches the pack's sample data.
  - It covers 5 pots, 12 months of transactions, To review items, splits, and Apple Pay taps.
- **Vite:** `vite.config.ts` reads the proxy target from `API_TARGET`. The default stays `http://localhost:8000`, so your normal workflow is unchanged.
- **Data check:** after each phase, confirm that no process I started has `data/spending.db` open, and that the file's modified time only moves when the live container syncs.

## 1. Web foundation

- **Tokens:** CSS custom properties from `banknote-kit.css`, in light and night, matching the system page values exactly.
  - Night follows the current behaviour (system setting plus the existing switch).
- **Fonts:** Bodoni Moda (figures and headings) and Instrument Sans (everything else).
  - Self-hosted through `@fontsource-variable` (OFL), so nothing loads from Google at runtime.
  - Numbers use tabular lining numerals, with the weights from the system page.
- **Base styles:** replace `index.css` with the kit's resets, type scale, spacing, radii, rules, buttons, inputs, selects, tables, the `.kv` list, sheets, popovers and focus rings.
- **Icons:** the web icon set from `viewer.js` `ICON`, as one `Icon` component.

## 2. The marks

React SVG components ported from `banknote-kit.js`, with identical geometry:

- `EBar`, the engraved bar:
  - waves for spent, hatching for pending, blank for what's left, crimson past the end for over;
  - the today notch sits after upfront payments.
- `Rosette`, the month rosette (once, on Pots).
- `Guilloche` band.
- `Lines` (smooth monotone curves; budget lines straight).
- `Pie` (Planned and Actual).
- `Stack` (dashboard bars).
- Status word and pot colour helpers, including the dashed-outline rule for pots 6 onwards.

Recharts is removed where the pack draws its own chart; the Sankey stays only if a pack screen keeps it.

## 3. App shell

- **Desktop:** the violet sidebar, with the wordmark, nav, To review count and night switch.
- **Phone width (≤ 700 px):**
  - a violet top bar with the wordmark, To review badge and menu;
  - the full-height violet menu;
  - the page top with the guilloche band, back link above the title, and title;
  - sheets rise from the bottom where desktop uses popovers.
- Live refresh (`useLiveRefresh`) is kept unchanged.

## 4. Pages, in this order

Each page is built for desktop, then phone; light, then night.

| # | Page | Pack screens | Notes |
|---|------|--------------|-------|
| 4.1 | Pots | desktop 01, phone P01, menu P02 | Rosette and overview, pot rows with `EBar` and status, pot notes, **drag to reorder** |
| 4.2 | Edit pots | 02, P03 | Total budget, pots, categories; drag handles replace up/down |
| 4.3 | Pot detail | 03, P04, split P05 | Move to another pot, split across pots |
| 4.4 | To review | 04/05, P06–P08 | Out, Asked every time, In, Apple Pay; split by %; "Always split this way" |
| 4.5 | Transactions | 11, P11, P12 | Grouped by day on phone; edit sheet |
| 4.6 | Dashboard | 06, 06b, 07, P09, P09b, P10 | Stack, drilldown, itemised, year so far (saved plus averages, months over, highest, lowest), smooth lines |
| 4.7 | Budget | 08, P14 | Planned and Actual pies, category rows |
| 4.8 | Upload | 09, P13 | |
| 4.9 | Labelling: rules, rule editor, categories | 10, 12, 13, P15–P17 | Categories rows wrap their actions on phone |
| 4.10 | Setup (live setup) | 14, P18 | |
| 4.11 | Settings | 15, P19 | |

(Desktop screen numbers follow `banknote.html`; confirm each against the pack while building.)

## 5. Drag to reorder pots (new)

- **Where:** the Pots page and Edit pots, on web (desktop and phone) and on iPhone.
- **Web, pointer:** press on the row's grip and drag (click and drag). The row lifts and the others make room.
- **Web, touch:** press and hold for about 350 ms on the row, then drag up or down. A short tap still opens the pot, and scrolling still works.
- **Keyboard:** focus the grip, press Space to pick the pot up, move it with ↑/↓, then Space to drop it or Esc to cancel. The change is announced through a live region.
- **Saving:**
  - The new order shows immediately, then is sent with `PUT /api/pot-order` (every pot id, once).
  - If saving fails, the list goes back to the old order and an inline message says so.
  - The order comes from the server, so web, iPhone and widgets all show the same order every time they open.
- **iPhone:**
  - Long-press then drag in the Pots list (`List` plus `ForEach.onMove`, iOS 16+, no edit mode), calling the same endpoint.
  - The widget snapshot follows the saved order.
- **Motion:** 320 ms with the system easing. With Reduce Motion on, rows swap without animating.
- **Tests:**
  - Backend tests already cover `pot-order`; add one for a full round trip of the order.
  - Front-end logic for the new order is a pure function with unit checks.

## 6. iPhone app and widgets

- **Theme:**
  - Swift colours (`BK.Color`) and fonts: `Font.system(..., design: .serif)` for New York, and the system font for SF Pro, using Dynamic Type text styles from the system page.
  - The app follows the system appearance.
- **Marks:** `EBar`, `Rosette` and `Guilloche` as SwiftUI `Shape`/`Canvas`, matching the web geometry.
- **Structure:**
  - `TabView` with Pots, To review (with a badge) and Settings.
  - Pull to refresh.
  - Large titles and inset grouped lists.
- **Screens I01 to I13:**
  - Pots, Edit pots with keypad, detail with swipe actions, move/split sheet.
  - To review sections, category sheet, split, the "Ask every time?" alert.
  - To sort, Settings, Locked, Empty, Error.
- **Widgets (I14 to I16):**
  - Small and medium, restyled, with tinted rendering.
  - New Lock Screen widgets: `accessoryRectangular` and `accessoryCircular`.
- **Not compiled here.** Windows can't build SwiftUI, so this code is written carefully but **unbuilt**. See the iOS build checklist at the end.

## 7. Validation (unattended)

- **Backend:** `pytest` passes in full before and after (the in-memory database only).
- **Web:**
  - `npm run build` passes (`tsc -b` plus Vite).
  - Every page is screenshotted from the sandbox with headless Edge at 1440 px and 393 px, in light and night, and compared side by side with the pack's screens.
  - Differences are fixed or listed.
- **Behaviour:**
  - drag to reorder: mouse, touch emulation and keyboard, plus a reload to check the order persists;
  - every form and action on the sandbox;
  - live refresh still fires.
- **Accessibility:**
  - contrast as on the system page;
  - visible focus;
  - 44 px targets at phone width;
  - Reduce Motion respected.
- **Personal data:** `scripts/check_personal_data.py` passes (the pre-commit hook).

### Results (15 December 2026)

- **Backend:** 287 tests pass. **Web:** `tsc -b`, `npm run build` and 8 unit tests pass.
- **Screens:** all 13 views (11 pages plus the Labelling tabs) were shot at 1440 and 393 px, light and night. The only console message is the expected 404 on Pots.
- **Drag to reorder:** 11 of 11 checks pass: mouse, press and hold on touch, keyboard with announcement, Escape, a swipe still scrolls, and the order survives a reload.
- **Live refresh:** a tap posted from outside shows on the open page without a reload. Fixed along the way: the sidebar's To review badge now follows live changes too (before, it only updated on navigation).
- **Accessibility:**
  - axe (WCAG 2.1 AA) finds nothing on any page, at either width or in either theme. Fixed along the way: the faint ink `--ink-3` darkened from `#6b6475` to `#645d6e`, so it passes 4.5:1 on the selected-row and drop-zone papers too (web, iOS and the system page).
  - Every control has a target of at least 44 px on touch screens. Small text controls grow an invisible hit area, and ticks and radios grow to 22 px.
  - Keyboard focus is visible everywhere; pot cards draw their ring through `:has()`.
  - Nothing animates under Reduce Motion.
- **The real data, on a throwaway copy:** a read-only backup of `data/spending.db` was served on port 8101.
  - Every page loads at both widths: no errors, no sideways scroll, and no write calls.
  - The copy has 10 pots, which showed that the Dashboard's stacked bars drew pots 6–10 in the same fills as 1–5. Fixed: repeated pots are now lighter with a dashed edge, like their key, and a legend of more than six pots moves above the chart.
  - The copy was deleted afterwards. `data/spending.db` kept the same modified time and size throughout.

## 8. Documents

- `DESIGN.md`, written from the shipped tokens and components.
- `PRODUCT.md` brought up to date.
- A short handover with deploy steps:
  1. Back up `data/spending.db`.
  2. Rebuild the container.
  3. Build the iPhone app in Xcode.

## Backend changes

None planned. Any that proved necessary are listed here, with the reason and the test. None changes the schema or any stored row.

- **Transactions list: `status` and `account` on each payment** (`routers/transactions.py`, `schemas/transaction.py`). Read only. The ruled table shows Pending and the account a payment came from. Test: `tests/test_transaction_list.py`.
- **`POST /api/app/rules` for the phone** (`routers/phone.py`). The phone's "Always split … this way" saves a split rule through the same code as the web's `POST /api/labelling/rules`, behind the device token. Test: `test_the_phone_can_save_a_rule_that_always_splits_a_merchant` in `tests/test_pot_admin.py` (201 with a token, 401 without).

## Progress

- [x] 0 Sandbox and safety
- [x] 1 Web foundation
- [x] 2 Marks
- [x] 3 App shell
- [x] 4.1–4.11 Pages (all eleven, plus the legacy stylesheet reduced to its variable mapping)
- [x] 5 Drag to reorder (web)
- [x] 6 iPhone app and widgets (written unbuilt; see the build checklist in `ios/README.md`)
- [x] 7 Validation (results under section 7)
- [x] 8 Documents (`DESIGN.md`, `PRODUCT.md`, [handover](ui-redesign-handover.md))

## iOS build checklist (for you, on the Mac)

The full checklist is in [`ios/README.md`](../ios/README.md#ios-build-checklist-after-the-banknote-redesign). In short:

- Run `xcodegen`: there are new files in `Shared/` (`Theme.swift` and `Marks.swift`), and `project.yml` already compiles `Shared/` into both targets.
- The widget extension's `@main` is now a `WidgetBundle` with two widgets: Home Screen (small and medium) and Lock Screen (rectangular and circular).
- On a device, check that touch-and-hold reordering works outside Edit and survives a relaunch, and check that the tinted Home Screen stays readable.
