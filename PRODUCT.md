# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

A Vite + React web app and a native SwiftUI iPhone app (iOS 17+, with a home-screen widget) over one FastAPI backend. Redesign work starts on the web app; the chosen direction is then extended to the iPhone app.

## Users

One person: the owner, a UK-based individual managing their own money (GBP). They check the iPhone app daily, usually right after paying for something, to see what's left in each pot. They open the web app on a laptop for occasional longer sessions: confirming labels in To review, reading history and analytics, uploading statements, adjusting budgets and rules.

## Product Purpose

A personal budgeting tool built around monthly **pots**. Every payment gets a category, every category belongs to a pot, and each pot shows what's left this month against how far through the month it is. Success is knowing at a glance, at any moment, whether spending is on pace, and keeping every payment correctly labelled with little effort.

## Positioning

Live and personal: Chase transactions arrive through Lunch Flow, every Apple Pay tap counts the instant it happens (from an iPhone Shortcut), and a merchant-first labelling engine learns from corrections. It is a hobby app for one person, self-hosted on a home machine over Tailscale, not a commercial product.

## Operating Context

- Phone: quick glance after a tap; tabs Pots, To review (with a badge) and Settings; Home Screen and Lock Screen widgets; pull to refresh; Face ID lock.
- Web: sidebar app with two groups. **Live pots**: Pots, Pot detail, To review (with a count badge), Setup & accounts. **History**: Dashboard, Upload, Transactions, Budgeting, Labelling, Settings, Account, and People and invites for the owner. Sign Up, Sign in and the privacy notice sit outside it. It installs on a Home Screen, and shows a bar when there's a new version.
- Data sources: Chase via Lunch Flow (booked and pending), Apple Pay taps, uploaded PDF statements (Amex, Chase, Barclaycard).

## Capabilities and Constraints

Every current feature must remain in any redesign; no new features are added in mocks.

- **Pots:** total left this month, spent, money in to pots, salary, unbudgeted; a bar per pot with a month-progress tick; status on pace / ahead of pace / over budget; pending and Apple Pay amounts; upfront payments (a quarter of the budget or more) left out of pace; Edit pots (all budgets editable, totals update live, saved together); reorder pots by dragging (click and drag, or touch, hold and drag; also by keyboard), saved on the server so every device and the widget keep the order; refresh from bank; past and future months.
- **Pot detail:** this month's payments in a pot; move a payment to another pot; split a payment across pots; remove an Apple Pay tap that didn't go through.
- **To review:** unconfirmed payments; spending grouped by merchant with one-tap confirm of the suggestion or Change; "asked every time" merchants one payment at a time, which can be split across pots by percentage and the split kept as a rule; money in set for just this one / only when it's this amount / always for this payer; Apple Pay taps get a pot; clear everything before a date.
- **Dashboard:** monthly spend by category, income vs expenses, spending flow, top merchants, breakdown by category, unspent money per month, category drilldown, recategorise, clear data.
- **Upload:** drag-and-drop PDF statements, source auto-detected, duplicate review.
- **Transactions:** searchable, filterable list; per-payment category correction with reach (just this one, this and future, past and future); splits; merchant details.
- **Budgeting:** create (from history template or blank), compare budget vs actual.
- **Labelling:** tabs Learned, Rules, Merchants, Categories (add, rename, hide, choose pot; category kinds spend / income / salary / internal).
- **Setup & accounts / Settings:** bank connection (a Lunch Flow key, kept locked), linked accounts with last sync and errors, phones, the names on your bank accounts, test an Apple Pay tap.
- **Sign Up, Sign in and Getting started:** join from an invite link with a name and a passkey, then four steps: Home Screen, budgets, names, payments.
- **Account:** your name, passkeys, the people who share your pots, plan, download everything, delete the account.
- **People and invites** (owner only): invite links, accounts with who and when but never money, new passkey links, delete an account.
- Transfers between own accounts never count. Salary shows as income, not in a pot.

Terminology to keep: pot, To review, money in, Apple Pay tap, pending, on pace / ahead / over, upfront.

## Brand Commitments

The pots concept and its vocabulary are binding. The app is called "Pots" everywhere.

Chosen direction (14 Dec 2026): **Banknote** (design-packs/banknote.html). Binding until the user says otherwise:
- **Simple, like the budgeting it provides.** Simple words, simple visuals, as little text as possible. No sentence may repeat what a figure, bar or label on the same screen already says; no legend where the visual is obvious.
- **One palette, everywhere.** The Banknote palette stays as is and is used consistently across the product: cream security paper, intaglio violet, one ink per pot, crimson for over, teal for money in and saved; UV night mode with the same roles. The same palette and night mode apply to every platform.
- **Bars for progress, pies only for composition.** A pot's spending is an engraved horizontal bar with three marks (engraved = spent, hatched = pending, blank = left), crimson past the budget, a small notch for today. Pies appear only where shares of a whole are the point (Budgeting: planned against actual).
- **Sturdy figures.** Bodoni Moda at its small optical size (opsz 11), 600 for figures; minus and plus signs set in Instrument Sans. No figure may read as hairlines on bright paper.
- **Three platforms:** web on desktop, web on a phone browser, and the native iPhone app (with widget).
- **Type per platform.** Web: Bodoni Moda (opsz 11) with Instrument Sans. iPhone and widgets: New York (`design: .serif`) for titles, pot names and figures, SF Pro for the interface, so Dynamic Type and system rendering come free. Decided 15 Dec 2026.
- **Words.** The name stays Pots. "In" and "Out" replace "Money in" and "Spending" everywhere; "Left", "Saved", "Over budget", "Ahead of the month", "On pace" are the only status words.
- **Lines are smooth** (monotone curves that never dip below zero); budget lines stay straight. The month rosette appears once, on Pots; the per-pot view uses bars.
- **Final pack:** design-packs/banknote.html, banknote-phone.html, banknote-ios.html, banknote-system.html, built on banknote-kit.css and banknote-kit.js. Signed off and implemented on `feature/ui-redesign` (15 Dec 2026); DESIGN.md is written from the shipped code.
- **Decisions at sign-off (15 Dec 2026):** the iPhone tab bar is Pots / To review / Settings with pull to refresh; new Lock Screen widgets (rectangular and circular); no small pot notes on the iPhone; pots beyond the fifth reuse the inks with a dashed outline; motion is bars 320 ms and rosette 600 ms, instant with Reduce Motion.
- **iPhone Dashboard (16 Dec 2026):** the web Dashboard comes to the iPhone like for like, as its own tab (Pots / Dashboard / To review / Settings), with every card, the folded sections, the date ranges and Recategorise. Charts feel dynamic, smooth and a little bouncy: they spring in the first time they are seen (about 700 ms, a small overshoot) and glide to new figures when the months, pot or category change; instant with Reduce Motion.
- **Dashboard follow-ups (16 Dec 2026):**
  - Every Dashboard figure, on the web and the iPhone, is net spending: refunds and all money from people come off, and In is income only. The spending flow alone keeps money from people on its income side.
  - Hovering (web) or holding (iPhone) a line chart shows a dashed line at the month with each value.
  - On the iPhone, a box pinned above Each month and the line chart chooses a pot and category for those two charts only. It opens on every pot, and tapping a chosen chip again lets it go; there is no "All pots" chip. The web Dashboard works the same way: it opens on every pot, and choosing the chosen pot (legend or band) again lets it go.
  - The iPhone gains Settings › Appearance (Light, Night, Match system).

## Evidence on Hand

No real data may appear in design work. Mocks use synthetic GBP data modelled on `backend/seed.example.json` (Rent & bills £1,500, Groceries £400, Eating out £300, Transport £150, Everything else £200) and must be labelled as sample data.

## Next Phase: Invited Users

Decided 18 Dec 2026. Pots is to become an app other people can use. People the owner invites install it on iPhone or Android, or open it on the web, create an account, link their own UK banks and budget with pots. Updates reach them without effort.

- **A hosted MVP comes first.** Today's app runs online for invited friends, with one database per account and bank data fetched on the owner's server. During this pilot the owner could read friends' data. The owner promises not to, and the privacy notice says so.
- **Once strangers are invited, the owner can never read anyone's account data.** Before then Pots becomes end-to-end encrypted. Only each person holds the keys, the server stores and relays ciphertext, and bank sync, labelling, pots and the Dashboard run on each person's devices.
- **Bank connection comes with Pots,** on a provider contract held by the company. Until it is signed, friends use statement uploads and Apple Pay taps, and their own Lunch Flow key if Lunch Flow allows it.
- **The owner covers the costs at first.** Plans and subscriptions are built in from the start, and every account begins on the free plan.
- **The banks that matter first** are Chase, Barclays, Amex, Monzo, Revolut, NatWest and Royal Bank of Scotland. Starling is out of scope for now.
- **Pots are shared only by signing in to the same account.** An account can hold several people's passkeys, and nothing is shared between accounts.
- **Every install has accounts, self-hosted ones too.** People sign in with a passkey, and no install runs without sign-in. An existing install's data becomes its first account.
- **People join from an invite link, and Sign Up asks for a name only.** Pots holds no email addresses.
- **A lost passkey is replaced through the owner,** who makes a one-time link that adds a new passkey for that person.
- **A new account starts with five starter pots** (Rent & bills, Groceries, Eating out, Transport, Everything else) with their categories in them and every budget at £0.
- **Apple Pay and Google Pay taps both count.**
- **It starts with people the owner knows and may become a business.** A company, with Apple and Google developer accounts in its name, comes before strangers are invited.
- **One cross-platform phone app** (React Native with Expo) for iPhone and Android follows the web MVP and replaces the SwiftUI screens. iPhone figures use New York. Widgets are drawn by the same code, with a file for each kind of phone.
- **The name will be "Pots: …" with a short tagline,** for example "Pots: Finances in one place", rather than Pots on its own. The name hasn't been researched yet.

Built 19 Dec 2026 (`feature/accounts`), with choices made along the way:

- **Only the owner can connect a bank,** until `LUNCHFLOW_FOR_EVERYONE` is turned on. Friends upload statements and record taps.
- **The owner can't delete their own account while others have one,** and nobody else in the owner's account can delete it.
- **A download leaves out the bank key.**

### One app and a server the owner runs

Decided 19 Dec 2026. Where this differs from the list above, this is the newer plan.

- **People download one app and need nothing else.** They sign up and connect their banks inside it. It talks to a central server that the owner hosts. Running your own copy stays possible but isn't what Pots is built around.
- **Banks connect inside the app,** most likely through Yapily or TrueLayer, on the owner's contract. Nobody signs up to another service.
- **The app is light.** It gets its figures from the server, keeps a copy on the phone, and refreshes when it can. The labelling and the sums stay in the Python server, so it isn't retired.
- **With no server, the app still opens and works** on its last good figures. A banner says the connection has dropped and the figures may be out of date. Changes wait on the phone and are sent later.
- **Each Dashboard graph has a ••• menu to hide it,** on the web and in the app.
- **The SwiftUI app gets no more fixes.** It stays until the new app replaces it.
- **Still to decide: what the owner can see.** A central server that does the sums can read the payments it does them on, so "the owner can never read anyone's data" can't be met by design any more. It needs a new promise before strangers are invited. The end-to-end encrypted design is kept in the design document in case the answer is to go back to it.

Built 19 Dec 2026 (`feature/phone-app`), with choices made along the way:

- **The app signs in through the phone's browser,** so passkeys work without the app being tied to one web address.
- **Adding, renaming and deleting pots, statements and connecting a bank stay on the web** for now. The app opens them.

## Product Principles

1. What's left, right now, beats history: the live answer comes first.
2. Labelling should cost one tap when the app's guess is right.
3. Pace, not just totals: a pot is judged against how far through the month it is.
4. Built for one person's real habits; no features for imagined users.
