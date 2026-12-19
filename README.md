# Pots

A budgeting app for UK bank data that you run yourself, for you and the people
you invite. It reads your bank statements
(PDFs from Amex, Chase and Barclaycard) and, optionally, syncs your current
account live through [Lunch Flow](https://www.lunchflow.app). It labels every
payment and shows what's left in each monthly **pot**: Rent & bills,
Groceries, Eating out and so on.

- **Web app:** Pots, To review, Transactions, Dashboard, Budgeting,
  Labelling, Upload, and Setup & accounts. It works on a desktop and in a
  phone browser, in light or dark.
- **An app for iPhone and Android** (optional), with widgets. It opens on its
  last good figures even when the server is down. On an iPhone, an Apple Pay
  Shortcut takes a payment off its pot the moment you tap.
- **An account for each person:** they join from a link you send, sign in with a
  passkey, and have a database file of their own.
- **Your data stays on your machine,** in SQLite files that are never committed.

Commands for day-to-day use are in the **[cheatsheet](docs/cheatsheet.md)**.

## Quick start with Docker

You need [Docker](https://docs.docker.com/get-docker/) (Docker Desktop on
Windows or a Mac).

```bash
git clone https://github.com/Armangharleghi1999/billing-report
cd billing-report
cp backend/.env.example backend/.env    # Compose needs this file; leave it as it is to start
docker compose up -d --build
docker compose logs api                 # has the link that sets you up
```

The log has a link like `http://localhost:8000/join#…`. Open it, type your name
and make a passkey, and you're the owner of this Pots. The link works once, for
24 hours; restart the app for a new one. The data goes in `data/`.

**Choose the address first if it won't be `localhost`.** A passkey works only at
the address it was made at, so set `PUBLIC_URL` in `backend/.env` to the address
you'll really use before you open the link. It has to be `https://`, except on
`localhost`.

The port only answers on this machine. To reach it from your phone, see
[Make it reachable from your phone](docs/live-pots-setup.md#4-make-it-reachable-from-your-phone-tailscale).

## Quick start without Docker

You need Python 3.11+ and Node.js 18+.

```bash
# Terminal 1: the API on http://localhost:8000
cd backend
python -m venv .venv
source .venv/Scripts/activate     # PowerShell: .venv\Scripts\Activate.ps1   macOS / Linux: source .venv/bin/activate
pip install -e ".[dev]"
cp .env.example .env              # then set PUBLIC_URL=http://localhost:5173
python -m uvicorn app.main:app --reload --port 8000

# Terminal 2: the web app on http://localhost:5173 (it calls the API on :8000)
cd frontend
npm install
npm run dev
```

Open the link the API prints when it starts. Set `PUBLIC_URL` to the address in
your browser: `http://localhost:5173` with Vite, or `http://localhost:8000`
without it.

Run the API from `backend/`. It reads `backend/.env` from there and keeps its
database in `backend/data/spending.db`, which is separate from Docker's
`data/`. To serve the web app from the API without Vite, run
`npm run build` in `frontend/` once. The API then serves it at
<http://localhost:8000> too.

## First steps

1. **Follow Getting started,** which opens after you sign up. It puts Pots on
   your Home Screen, sets your budgets and adds your first payments.
2. **Add some payments.** Either upload statement PDFs on **Upload** (the
   bank is detected automatically), or connect a bank on **Setup & accounts**
   with a Lunch Flow key: see [docs/live-pots-setup.md](docs/live-pots-setup.md).
3. **Make your pots.** On **Pots**, choose *Edit pots* to add pots, set
   each one's monthly budget and choose which categories count in it. Drag a
   pot to reorder it. Alternatively, load pots and rules from a file: copy
   `backend/seed.example.json` to `backend/seed.json`, edit it, and run
   `python -m app.cli seed seed.json` (see the [cheatsheet](docs/cheatsheet.md)).
4. **Confirm labels in To review.** Anything the app isn't sure about waits
   there, grouped by merchant. What you confirm is learned for next time.
5. **Invite people** on **People and invites**. Each link makes one account with
   its own pots. To share your own pots, use *Invite someone to share* on
   **Account** instead.
6. Follow your month on **Pots** and look back on **Dashboard**.

## How it works

```
PDF statements ─┐
Lunch Flow sync ┼─> transactions ─> labelling ─> category ─> pot ─> web app / iPhone
Apple Pay taps ─┘      (SQLite)
```

- **Getting payments in.** Uploaded statements are parsed and
  de-duplicated. Lunch Flow is polled every hour, and a payment from the
  bank replaces the Apple Pay tap it matches.
- **Labelling.** Each payment's description is cleaned and its merchant is
  found. Transfers between your own accounts are spotted and left out. The
  category then comes from, in order: your own correction, a rule, the
  merchant's usual category, or a suggestion. Anything unsure waits in
  **To review**. Details are in [docs/rules.md](docs/rules.md).
- **Accounts.** Each account has its own database file, and a request only ever
  opens the file of whoever is signed in. `sign-in.db` holds names, the public
  half of each passkey, and invites, but nothing about money.
- **Pots.** Each category belongs to a pot. What's left is the budget,
  minus spending and taps, plus money paid into the pot. Spending without a pot counts in
  the default pot.
- **Dashboard.** It shows net spending: refunds and money from people come
  off.

## Project layout

```
backend/            FastAPI + SQLAlchemy (async) on SQLite
  app/routers/      HTTP endpoints, all under /api
  app/accounts/     accounts, passkeys, invites, and which database a request gets
  app/labelling/    cleaners, merchants, transfers, rules, the decision engine
  app/services/     statement parsers, de-duplication, analytics, pots, Lunch Flow sync, taps
  app/models/       database tables
  app/cli.py        command-line helpers (python -m app.cli)
  tests/            pytest
frontend/           React + TypeScript + Vite
  src/pages/        one file per page; pots/ holds Pots, Pot detail, To review, Setup
  src/ui/           the design kit: charts, money, icons, dialog, theme
mobile/             the app for iPhone and Android (React Native and Expo), with its widgets
ios/                the earlier SwiftUI iPhone app, which mobile/ replaces
scripts/            Docker restart, sandbox, personal data check, merchant list builder
docs/               setup and design documents
design-packs/       the Banknote design pack the UI is built from
DESIGN.md           design system: colours, type, components, motion
PRODUCT.md          who it's for and the product decisions
```

## Development

```bash
cd backend && python -m pytest                      # backend tests (with backend/.venv active)
cd frontend && npm test && npx tsc --noEmit         # frontend tests and type check
cd mobile && npm test && npx tsc --noEmit           # the phone app's
git config core.hooksPath .githooks                 # once per clone: blocks personal data in commits
```

To try changes on made-up data without touching your own database, use the
sandbox (`scripts/sandbox/run.sh`). It's in the [cheatsheet](docs/cheatsheet.md#sandbox).

## Documentation

| Document | What's in it |
|---|---|
| [docs/cheatsheet.md](docs/cheatsheet.md) | Docker, CLI and script commands |
| [docs/live-pots-setup.md](docs/live-pots-setup.md) | Lunch Flow, Tailscale, phones, the Apple Pay Shortcut, the phone API |
| [docs/rules.md](docs/rules.md) | How payments are labelled, and how to correct them |
| [docs/rules-v2-design.md](docs/rules-v2-design.md) | The full labelling design and its reasons |
| [mobile/README.md](mobile/README.md) | The phone app: how it works, and building it for Android and iPhone |
| [ios/README.md](ios/README.md) | The earlier SwiftUI iPhone app |
| [DESIGN.md](DESIGN.md) | The Banknote design system |
