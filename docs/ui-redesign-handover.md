# Banknote redesign: handover

The redesign from the signed-off Banknote pack is on the branch `feature/ui-redesign`, pushed to GitHub with one commit per step. There is no pull request yet. The plan and its progress are in [ui-redesign-plan.md](ui-redesign-plan.md), and the design system is in [../DESIGN.md](../DESIGN.md).

## What changed

- **Web app:** every page, in Banknote. The pages are Pots, Pot detail, To review, Transactions, Dashboard, Upload, Budgeting, Labelling (Learned, Rules, Merchants and Categories), Setup & accounts, and Settings. Each works on a desktop and in a phone browser, in Light, Night or Match system.
- **Drag to reorder pots:** click and drag on the web, or touch, hold and drag on a phone; the keyboard works too. The order is saved on the server, so it holds on every device, in the iPhone app and in the widget, every time you open it.
- **iPhone app and widgets:** restyled to match, with three tabs (Pots, To review, Settings), the month rosette, reordering, the new "asked every time" sheet (split by percentage, keep the split as a rule), and new Lock Screen widgets. **The iPhone code was written without a Mac and has never been compiled.**
- **Backend:** two small additions, with no schema change and no stored row changed:
  - the Transactions list now returns each payment's `status` and `account`;
  - a new `POST /api/app/rules`, so the phone can save a split rule.

  Both have tests.

## Your data

Nothing in this work touched `data/spending.db` or anything else under `data/`, and the live container on port 8000 was never rebuilt or restarted.

- All testing ran against a sandbox: a made-up database on port 8100, with no bank sync and no keys.
- The one check on real data used a read-only backup copy in a temporary folder, served on port 8101. Every page was opened and nothing was written. The copy was then deleted. `data/spending.db` kept the same modified time and size throughout.

## Deploy

1. **Back up the database.** Copy `data/spending.db` somewhere safe, for example `data/backups/spending-before-banknote.db`. The restart script below also makes its own backup, but a manual copy costs nothing.
2. **Get the code into your working copy.** Either check out `feature/ui-redesign`, or merge it into `develop` (through a pull request if you'd like to review it first).
3. **Rebuild and restart the container:**
   ```
   powershell -ExecutionPolicy Bypass -File scripts\restart-docker.ps1
   ```
   You can also double-click `scripts\restart-docker.cmd`, or run `scripts/restart-docker.sh` from Git Bash. The image builds the web app, and its fonts come from npm (Bodoni Moda and Instrument Sans). Nothing needs migrating.
4. **Check the web app.**
   - Open Pots: your pots should be in their usual order, with their inks.
   - Drag one pot to a new place, reload, and check it stayed.
   - Open To review and check the count matches the sidebar badge.
5. **Build the iPhone app** on the Mac: run `xcodegen`, then build and run. Then work through the **iOS build checklist** in [../ios/README.md](../ios/README.md#ios-build-checklist-after-the-banknote-redesign).
   - Expect a few compile errors; the checklist lists the likely places.
   - Check two things on the phone:
     - whether you can touch, hold and drag a pot on Pots without tapping Edit first;
     - whether the Lock Screen widgets read well.

## Worth knowing

- **Pre-existing bug, not fixed here:** when Upload finds a duplicate and you choose **Replace**, `resolve_duplicates` in `backend/app/routers/ingest.py` deletes the existing payment but doesn't insert the new one, so the payment is lost. Choose **Skip** until it's fixed. It is worth its own small branch with a test.
- **Accessibility and contrast:**
  - The faint ink was darkened slightly (`#6b6475` to `#645d6e`) so it passes WCAG AA on every paper. The system page in the design pack was updated to match.
  - axe finds no WCAG 2.1 AA problems on any page.
  - Touch targets are at least 44 px on phones.
- **Pots past the fifth** reuse the inks. Their key has a dashed outline, and in the Dashboard's stacked bars they're lighter with a dashed edge. With your 10 pots, the Dashboard legend sits above the chart instead of beside the title.
- **The To review badge** in the sidebar now updates live when a tap or a sync adds a payment. Before, it only updated when you moved between pages.
- **Legacy charts:** the folded "Spending by category", "Spending flow" and "Categories by month" charts on the Dashboard still use the old components. They are mapped onto the new colours through the small `:root` block left in `frontend/src/index.css`.
