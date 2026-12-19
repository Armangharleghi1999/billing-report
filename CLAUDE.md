# CLAUDE.md

Guidance for AI assistants working in this repository.

## The project

**Pots** is a self-hosted budgeting app for UK bank data. It is meant to be
cloned and run with `docker compose up`, for its owner and the people they
invite. Each account has its own pots and its own database. It reads statement PDFs
(Amex, Chase, Barclaycard) and syncs a current account through Lunch Flow. It
labels every payment with a category, and each category belongs to a monthly
**pot** with a budget. Pots shows what's left this month, To review asks
about payments the app isn't sure of, and the Dashboard looks back.

It has four parts that share one API:

- `backend/`: FastAPI, async SQLAlchemy, SQLite. It also serves the built
  web app.
- `frontend/`: React, TypeScript and Vite. Pages are in `src/pages/`; the
  design kit (charts, money, icons, theme) is in `src/ui/`.
- `ios/`: a SwiftUI iPhone app, widgets and Lock Screen widgets. It uses an
  XcodeGen project and talks to `/api/app/*` with a device token. It gets no
  more changes: `mobile/` replaces it.
- `mobile/`: the phone app for iPhone and Android, in React Native with Expo.
  It also uses `/api/app/*`. Screens read the phone's own copy, so they work
  with the server down (`src/lib/store.ts`). `mobile/README.md` covers it.

`README.md` covers setup, and `docs/cheatsheet.md` covers commands.

## How it works

0. **Accounts** (`app/accounts/`). `data/sign-in.db` holds people, passkeys,
   invites and phone tokens, and never anything about money. Each account's data
   is in its own SQLite file (`spending.db` for the first, `accounts/<id>.db` for
   the rest). A browser signs in with a passkey and gets a cookie; a phone sends
   a token, which only opens `/api/app/*`. `current_account` picks the file.
1. **Payments come in** from three places: uploaded PDFs
   (`services/pdf_parser/`, de-duplicated by `services/deduplication.py`),
   the hourly Lunch Flow sync (`services/sync.py`, `services/scheduler.py`),
   and Apple Pay taps from an iPhone Shortcut (`services/taps.py`). A bank
   payment replaces the tap it matches.
2. **Labelling** (`app/labelling/`, explained in `docs/rules.md`):
   - Clean the description and find the merchant.
   - Spot transfers between your own accounts.
   - Choose the category, first match wins: a manual label, a rule, the
     merchant's usual category, a suggestion, or unknown.
   - Choose the pot: a split or manual pot, then the category's pot, then
     the default pot.
   - Unsure payments wait in To review. The engine relabels every payment
     after each change.
3. **Pots** (`services/pots.py`): remaining = budget − spending − unmatched
   taps + money paid into the pot. Spending with no pot counts in the
   default pot.
4. **Analytics** (`services/analytics.py`) power the Dashboard. Its figures
   are net spending: refunds and money from people come off.

Domain facts that are easy to get wrong:

- There is no shared database session. Get one from `get_session` in a route, or
  `dbs.session(account)` elsewhere. Anything remembered between requests goes in
  `accounts/state.py`, per account.
- Every new route needs `current_account`, `signed_in` or `require_owner`. A
  test fails if one has none.
- Logs say which account (its id) and the type of an error, never names,
  payees, amounts or bank details.
- Amounts are stored positive. Direction is `is_credit`.
- A category's behaviour comes from its `kind` (spend, income, salary,
  internal), never from its name. Shared SQL filters (`IS_SPENDING`,
  `IS_FROM_PEOPLE`, …) are in `app/labelling/sql.py`.
- There are no Alembic migrations in use. On start-up, `create_all` makes
  any new tables and `services/schema_upgrade.py` adds new columns to
  existing ones. Schema changes must be additive only, and safe to run on
  every start.

## Rules

- **Never touch real data.** Don't open, write, copy over or delete
  `data/spending.db` or anything else in `data/`, `backend/data/` or
  `Statements/`. Don't commit `.env`, `seed.json`, databases or statements.
- **`localhost:8000` may be the owner's live app.** It runs on their real
  database and syncs every hour, and the Vite dev server proxies to it by
  default. Never rebuild, restart or stop that container unless asked.
- **Test against the sandbox:** `scripts/sandbox/run.sh seed`, then `serve`
  (port 8100), and point Vite at it with `API_TARGET=http://localhost:8100`
  on another port. Use made-up data only, in tests, docs and screenshots.
- **Run `python scripts/check_personal_data.py` before committing.** It is
  also the pre-commit hook (`git config core.hooksPath .githooks`).
- **Never show the owner other people's money.** The owner's page has names,
  dates and sizes only.
- **Never commit Apple fonts.** `design-packs/.local-fonts/` is for local
  mock-ups only.
- **The iPhone code can't be compiled on Windows.** Keep Swift changes
  careful and simple, check new names don't clash across files, and add
  checks to `ios/README.md` for the owner to run on a Mac. New Swift files
  need `xcodegen` to be run again.
- **Keep every existing feature.** "Pots" is the product's name and core
  idea.

## Working conventions

- **Backend tests:** from `backend/`, run `.venv/Scripts/python -m pytest`
  (`.venv/bin/python` on macOS and Linux). Tests use an in-memory database
  (`tests/conftest.py`).
- **Frontend checks:** from `frontend/`, run `npx tsc --noEmit` and
  `npm test`. Don't run Prettier over existing files.
- **Phone app checks:** from `mobile/`, run `npx tsc --noEmit` and `npm test`.
  A new kind of change goes in `src/lib/changes.ts`, with how it's sent and how
  it's drawn before the server has it. Try it with the server off too.
- **Tests** have descriptive names and follow Arrange / Act / Assert. Watch
  a new test fail for the right reason before making it pass.
- **Design** follows `DESIGN.md` (the Banknote system: tokens, type,
  components, motion), with the source pack in `design-packs/banknote*.html`.
  Product decisions are recorded in `PRODUCT.md`. Add to it when the owner
  decides something.
- **UI copy** is plain British English: short, concrete, in the user's
  words ("What's left", "To review"), never technical.
- **Git:** one commit per step, with a plain-English subject. Branch from
  `develop`; pull requests go into `develop`.
