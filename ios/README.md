# Pots: iPhone app

SwiftUI app and home-screen widget for the live pots backend
(see [../docs/live-pots-setup.md](../docs/live-pots-setup.md)). iOS 17 or later.

## Screens

- **Pots** (home): total left this month, a bar per pot with a tick for how
  far through the month you are (green on pace, orange ahead of pace, red
  over budget), pending and Apple Pay amounts, pull to refresh.
  **Edit pots** unlocks every pot's budget; the total and what's left update
  as you type, and Save stores them all at once.
- **Pot detail**: this month's payments in the pot. Tap or swipe to move one
  to another pot; swipe to remove an Apple Pay tap that didn't go through.
- **To sort**: money in with no pot and spending no rule recognised. For money
  in you can save a rule so that payer always goes to the same pot.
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
