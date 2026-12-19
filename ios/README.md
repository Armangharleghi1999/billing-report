# Pots: iPhone app

SwiftUI app and home-screen widget for the live pots backend
(see [../docs/live-pots-setup.md](../docs/live-pots-setup.md)). iOS 17 or later.

## Screens

The app wears the Banknote look of the web app (see `../DESIGN.md`): warm
paper, serif figures, an engraved bar per pot and a pot ink per pot, in the
pots' own order. Three tabs: **Pots**, **To review** (with a badge) and
**Settings**; pull to refresh on each.

- **Pots** (home): the month as a rosette with what's left in the middle,
  "Day X of Y", then Spent, In and Not in a pot, then a row per pot with its
  engraved bar, a notch for how far through the month you are, and On pace,
  Ahead of the month or Over budget. A payment of a quarter of a pot's budget
  or more (rent, a trip paid in full) counts as paid upfront: pace is judged on
  the rest of the spending against the rest of the budget.
  **Rearrange pots**: touch and hold a pot, then drag it up or down. **Edit**
  also shows the drag handles, with every pot's budget to change; the total
  updates as you type and Save stores them all at once. The order is saved on
  the server (`PUT /api/app/pot-order`), so the web and the widget use it too.
  Pots past the fifth reuse the inks with a dashed key.
- **Pot detail**: what's left in a big serif figure, the bar, and this month's
  payments. Swipe to move one to another pot or split it across pots; swipe to
  remove an Apple Pay tap that didn't go through.
- **To review**: every payment that isn't confirmed, as on the web, with
  Confirm all in the toolbar. **Out**: spending grouped by merchant, Confirm
  takes the suggestion, tapping the row picks another category (and lists the
  group's payments to give one its own). **Asked every time**: one payment at
  a time; pick a category, or split it across pots by percentage and keep the
  split for next time (saved as a rule, `POST /api/app/rules`). **In**: money
  in, for just this one, only when it's that amount, or always for the payer.
  **Apple Pay**: taps get a pot, not a category. Against an older server
  without `/api/app/review`, the tab falls back to **To sort**.
- **Dashboard**: the web Dashboard, card for card, in net spending (refunds
  and money from people come off). A box pinned above **Each month** and the
  **line chart** below it holds a row of pots and a row of categories: it
  opens on every pot; choosing one (or tapping its band in Each month) brings
  it to the bottom of each bar in full ink and draws it in the line chart
  (Total against its budget, or Itemised by merchant); tap a chosen chip again
  to let it go. Then **The year so far**,
  **In and out**, **Where the money went** (the last whole month), **Top
  merchants** and **Saved each month**; folded away below are **Spending by
  category** (a ring per month; tap a piece for that category month by month),
  **Spending flow** (tap a category to follow it to its merchants) and
  **Categories by month** (tap a month to change a payment's category or its
  merchant's note, then Save). The calendar button picks the months, as on the
  web; Recategorise is under the ••• button. Hold a chart and slide to read
  each month: a dashed line, a dot on each line and the month's figures. Charts spring in the first time they scroll into view and move
  to their new places when the months, the pot or the category change; with
  Reduce Motion they show at once. Settings > Dashboard graphs hides any card.
- **Settings**: server address and device token, Appearance (Light, Night or
  Match system, as on the web), Face ID lock, linked accounts with their last
  sync, the Dashboard graphs to show, and the card names Apple Pay taps match.
- **Widgets**: small (left this month and the month's bar) and medium (also
  the first four pots, in your order, in their inks) on the Home Screen; a
  rectangular and a circular widget on the Lock Screen. They show the numbers
  from the last time the app loaded.

> **Untested.** The Banknote redesign of the app and widgets was written
> without a Mac and has never been compiled. See the build checklist below.

## iOS build checklist (after the Banknote redesign)

1. `xcodegen`, then build both targets. Likely compile fixes in the new code:
   - `Shared/Marks.swift`: the `Canvas` drawing helpers that take
     `inout GraphicsContext`, and `RingArc`/`RosetteWave` as `Shape`s (a
     stored closure or non-`Animatable` property may need `animatableData`).
   - `Views/PotsView.swift`: `.environment(\.editMode, .constant(...))` on the
     List, and `Text` concatenations with `foregroundStyle`.
   - `Views/ReviewViews.swift`: `let` declarations inside the `@ViewBuilder`
     `content(_:)`, the `if` inside `.toolbar`, `NavigationLink(value:)` with
     `ReviewItem`.
   - `BudgetPotsWidget.swift`: `@main` moved to the `WidgetBundle`;
     `widgetRenderingMode` needs iOS 16+, so it's fine on 17.
2. **Rearrange pots**: touch and hold a pot on Pots and drag it. If iOS only
   allows the drag in Edit, that's the fallback: tap Edit and use the handles.
   Force-quit and reopen the app: the order must stay. Check the web shows the
   same order.
3. **To review**: the count matches the web's badge; Confirm one group; Confirm
   all; change a group's category; give one payment in a group its own
   category; set a money-in payment "only when it's £X"; give one merchant
   three different one-off categories and check "Ask every time?" appears.
4. **Asked every time**: split one payment 70/30 across two pots with "Always
   split … this way" on. On the web, the payment shows both parts and Labelling
   > Rules has the new split rule.
5. **Apple Pay**: move a tap to a pot; swipe to remove a test tap.
6. **Widgets**: add the small and medium Home Screen widgets and both Lock
   Screen widgets. Check the figures match Pots, the medium widget follows your
   pot order, and the Home Screen's tinted and clear styles stay readable.
7. **Accessibility**: Reduce Motion (Settings > Accessibility > Motion) makes
   the bars and the rosette appear at once; VoiceOver reads each pot's bar as
   "£x spent of £y"; the largest Dynamic Type size doesn't clip the figures.
8. Light and dark appearance on every screen.

## Dashboard checklist (iPhone Dashboard, also unbuilt)

1. In `ios/`, run `xcodegen` again: the Dashboard is four new files in
   `BudgetPots/Dashboard/`. Then build. Likely compile fixes: Swift Charts
   modifiers in `DashboardCharts.swift` (`annotation(overflowResolution:)`,
   `chartAngleSelection`, `ChartProxy.plotFrame`) and the result builders
   there (`let` inside `Chart { }`). The server needs the new
   `/api/app/dashboard` routes, so restart it from this branch first.
2. **Same figures as the web**: pick the same months on both (calendar
   button) and compare Each month's bars, The year so far and Top merchants.
   On first open it should start on "Months both cards cover" when the web
   does.
3. **Motion**: open the tab; each chart should grow from the baseline with a
   small bounce the first time it scrolls into view, and not again when you
   scroll back. Change the months, the pot and a category chip: the bars and
   lines should glide to their new heights rather than jump. The ring sweeps
   round; the Saved figures roll up.
4. **Touch**: a swipe over a chart scrolls the page; touch and hold then slide
   reads a month (a dashed line, a dot on each line and a callout, with a tick
   of haptics) on Each month, the line chart and In and out.
5. **The box**: it opens on every pot and stays pinned while Each month and
   the line chart scroll under it. Choose a pot: its bands drop to the bottom
   of each bar, the others fade, the budget line becomes the pot's and the
   line chart follows. Choose a category: it sits under the rest of its pot.
   Tap the chosen chip (or the chosen band) again: back to every pot. Net
   spending can dip below £0 in the line chart (money back beat spending).
6. **Categories by month**: open a month, change one payment's category and a
   merchant's note, Save; the table and the charts update. Change a note that
   was already saved: you're asked which to keep. Try this on the sandbox, not
   your real server.
7. **Settings > Dashboard graphs**: switch one off; the Dashboard hides it.
   **Settings > Appearance**: Light, Night and Match system each cross-fade
   the whole app, sheets too; Match system follows Control Centre again.
8. Reduce Motion on: nothing animates. VoiceOver: each chart reads its months
   (Swift Charts' audio graph), every chip and cell says what it is.
9. Light and dark on the Dashboard, with more than five pots (the repeated
   inks are lighter).

## Build and install (on the Mac)

1. Install Xcode from the Mac App Store and sign in with your Apple ID
   (Xcode > Settings > Accounts).
2. Install XcodeGen and generate the project:
   ```bash
   brew install xcodegen
   cd ios
   xcodegen
   open BudgetPots.xcodeproj
   ```
   Run `xcodegen` again after every pull: the project only lists the Swift
   files that existed when it was generated. If it's out of date, the build
   stops with "Not in the Xcode project: … run xcodegen". Projects generated
   before that check was added fail with "Cannot find '…' in scope" instead.
3. In `project.yml`, set `BUNDLE_ID_BASE` to something unique to you
   (e.g. `com.yourname.budgetpots`) and run `xcodegen` again. Then click the
   blue project icon, and for both targets (BudgetPots and BudgetPotsWidget)
   open *Signing & Capabilities* and pick your team.
   - To keep the team when you regenerate, copy its ID into
     `DEVELOPMENT_TEAM`. It is the 10-character code, not the team's name:
     `grep DEVELOPMENT_TEAM BudgetPots.xcodeproj/project.pbxproj` shows it
     once the team is picked.
   - With a free Apple ID, if signing fails on *App Groups*, remove that
     capability from both targets. The app works; the widget just can't show
     live numbers.
4. Plug in the iPhone, turn on Developer Mode (Settings > Privacy & Security),
   choose it as the run destination and press Run.
   - Turn Tailscale (or any VPN) off on the phone and the Mac while Xcode
     installs; it breaks the cable connection ("tunnel connection failed").
     Turn it back on on the phone afterwards.
   - The first time, trust your developer certificate on the phone:
     Settings > General > VPN & Device Management.
   - With a free Apple ID the app expires after 7 days; press Run again to renew.
   - With the paid Apple Developer Program, use Product > Archive >
     Distribute App > TestFlight Internal Only, then install from TestFlight
     (builds last 90 days).
5. On the phone, open Pots > Settings, enter the server's Tailscale address
   (e.g. `https://budget-pi.tail1234.ts.net`) and a token from
   **Phones** on **Setup & accounts** in the web app, then tap *Save and test connection*.
6. Add the widgets: long-press the Home Screen > Edit > Add Widget > Pots.
   For the Lock Screen ones, long-press the Lock Screen > Customize > Lock
   Screen > the widget row.

## Project layout

| Path | What |
| --- | --- |
| `project.yml` | XcodeGen definition: app + widget targets, App Group, Face ID text |
| `BudgetPots/` | App: models, API client, Keychain, Face ID lock, screens |
| `BudgetPots/Dashboard/` | The Dashboard tab: its data (`DashboardData.swift`), the screen, the main charts and the folded sections |
| `BudgetPotsWidget/` | WidgetKit extension |
| `Shared/` | Code in both targets: money formatting, widget snapshot, Banknote theme (`Theme.swift`) and marks (`Marks.swift`) |
