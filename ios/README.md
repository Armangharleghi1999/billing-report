# Pots: iPhone app

SwiftUI app and home-screen widget for the live pots backend
(see [../docs/live-pots-setup.md](../docs/live-pots-setup.md)). iOS 17 or later.

## Screens

- **Pots** (home): total left this month, a bar per pot with a tick for how
  far through the month you are (green on pace, orange ahead of pace, red
  over budget), pending and Apple Pay amounts, pull to refresh. A payment of
  a quarter of a pot's budget or more (rent, a trip paid in full) counts as
  paid upfront: pace is judged on the rest of the spending against the rest
  of the budget.
  **Edit pots** unlocks every pot's budget; the total and what's left update
  as you type, and Save stores them all at once.
- **Pot detail**: this month's payments in the pot. Tap or swipe to move one
  to another pot; swipe to remove an Apple Pay tap that didn't go through.
- **To review** (rules v2): every payment that isn't confirmed, as on the web.
  Spending is grouped by merchant with one tap to confirm the suggestion (or
  Change to pick the usual category); merchants asked about every time come
  one payment at a time, with Pot to move or split them; money in can be set
  for just this one, only when it's that amount, or always for the payer.
  Apple Pay taps get a pot, not a category. Against an older server without
  `/api/app/review`, the button falls back to the old **To sort** list.

> **Untested.** The To review screen (`Views/ReviewViews.swift`) was written
> without a Mac and has never been compiled. When you next build:
> 1. Fix any compile errors (most likely spots: the `Choice` enum's `switch`
>    expression, the `onPot: item.isTap ? nil : { ... }` argument, and
>    `ReviewItem.asItem`'s `Item(...)` initialiser order).
> 2. Open Pots > **To review**: the count should match the web's To review
>    badge, groups should match the web's Spending section.
> 3. Confirm a group, Change a group's category, set one money-in payment
>    "only when it's £X", and move an Apple Pay tap to a pot; check each on
>    the web afterwards.
> 4. Give one merchant three different one-off categories: the app should
>    offer "Ask every time".
> 5. Check that the buttons inside a group row can be tapped without
>    expanding or collapsing the group.
- **Settings**: server address and device token, Face ID lock, linked
  accounts and their last sync.
- **Widget** (small and medium): total left and the pots that need attention.
  It shows the numbers from the last time the app loaded.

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
   (e.g. `https://budget-pi.tail1234.ts.net`) and the device token from
   `python -m app.cli create-device iPhone`, then tap *Save and test connection*.
6. Add the widget: long-press the home screen > Edit > Add Widget > Pots.

## Project layout

| Path | What |
| --- | --- |
| `project.yml` | XcodeGen definition: app + widget targets, App Group, Face ID text |
| `BudgetPots/` | App: models, API client, Keychain, Face ID lock, screens |
| `BudgetPotsWidget/` | WidgetKit extension |
| `Shared/` | Code in both targets: money formatting, widget snapshot |
