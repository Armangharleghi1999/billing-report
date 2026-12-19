# Live pots: backend setup

The backend pulls your Chase current account from Lunch Flow on a timer and
receives every Apple Pay tap instantly from an iPhone Shortcut. Together they
keep the monthly pots current. The iPhone app (next milestone) reads the same
API.

```
iPhone Shortcut (every Apple Pay tap) ──┐
iPhone app (later)  ────────────────────┤ Tailscale ──> backend (Docker, home machine) ──> Lunch Flow ──> Chase
                                        │                        │
                                        └── notification: "Eating out: £182.40 left this month"
```

## What counts where

- **Bank transactions** (Chase via Lunch Flow, booked and pending) count against
  the pot for their category. Lunch Flow refreshes from Chase about once a day;
  the backend polls Lunch Flow every `SYNC_INTERVAL_MINUTES` and whenever the
  app asks.
- **Apple Pay taps** count the moment you pay. A tap on the Chase card is
  replaced by Chase's own transaction when it arrives (same amount, bank date
  from 1 day before to 6 days after the tap). Taps on Amex and Barclaycard
  stay as the record of that spending until those accounts are linked.
  A Chase tap with no bank match after 7 days stops counting (Shortcuts also
  fires on declined payments).
- **Transfers between your own accounts** (card repayments, savings, round-ups)
  never count. They are recognised by categories `Transfers`, `Savings`,
  `Investments` and `Payment`.
- **Salary** (category `Income`) is shown as income for the month, not added
  to a pot.
- **Other money in** goes to the pot of its category (Money from people
  paying you back for a meal goes back into Eating out). Money in with no
  confirmed category waits in **To review**.

## 1. Pick the home machine

Any always-on machine with Docker works: a Raspberry Pi 4/5 (64-bit OS), a
laptop that never sleeps, or the home PC. Turn on disk encryption
(FileVault / BitLocker / LUKS): the database holds your transactions.

## 2. Configure

```bash
git clone https://github.com/Armangharleghi1999/billing-report
cd billing-report
cp backend/.env.example backend/.env       # then set PUBLIC_URL and SECRET_KEY, below
cp /path/to/seed.json backend/seed.json    # your personal pots and rules (git-ignored)
mkdir -p data
# Optional: start from a database you already have (keeps your rules).
# It is personal, so it is not in git. Never copy over an existing
# data/spending.db: it would overwrite your history.
```

In `backend/.env`:

- **`PUBLIC_URL`** is the address you'll open Pots at. With Tailscale it's the
  `https://` address from [step 4](#4-make-it-reachable-from-your-phone-tailscale),
  so do that step first. Passkeys work only at this address, and Pots refuses
  changes sent from any other.
- **`SECRET_KEY`** locks the bank keys people save. Make one with
  `python -c "import secrets; print(secrets.token_urlsafe(32))"` and keep a copy.

In Lunch Flow, make sure each bank account is **activated** for the API;
until then `lunchflow-check` lists 0 accounts.

On Windows with Docker Desktop, run the commands below from PowerShell or Git
Bash in the repo folder. If `docker` is not found, open a new terminal after
Docker Desktop has started, or use
`%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe`.
In a WSL (Ubuntu) terminal, turn on your distro under Docker Desktop
**Settings → Resources → WSL integration** instead of installing Docker inside
WSL (a second engine there cannot see Docker Desktop's containers).

## 3. Start and set up

```bash
docker compose up -d --build
docker compose logs api      # open the link in it, and make your passkey
```

Then, in Pots, open **Setup & accounts** and paste your Lunch Flow key under
**Bank connection**. Pots checks it, saves it locked, and fetches your payments.

```bash
docker compose exec api python -m app.cli lunchflow-check   # card payments should say OUT
docker compose cp backend/seed.json api:/app/backend/seed.json   # the image leaves it out
docker compose exec api python -m app.cli setup seed.json   # pots and rules from your file
docker compose exec api python -m app.cli pots              # what's left this month
```

If `lunchflow-check` shows your spending as `IN`, set
`LUNCHFLOW_OUTFLOW_NEGATIVE=false` in `backend/.env` and run
`docker compose up -d` again.

Rerun the `cp` and `setup` lines after editing `seed.json`; setup is safe to
repeat.

**Updating to the latest code** (after a milestone, or for a fresh restart):
on Windows, double-click `scripts\restart-docker.cmd`, or run
`powershell -ExecutionPolicy Bypass -File scripts\restart-docker.ps1`. From WSL
or Git Bash, run `scripts/restart-docker.sh` (it hands over to the same
PowerShell script). It starts
Docker Desktop if needed, clears the build cache, rebuilds the image with no
cache, backs up everyone's data to `data\backups\` while the app is stopped
(keeping the last 10), starts the new image and waits for it to answer. Add
`-KeepCache` for a quicker rebuild.

The web app is served by the same container at <http://localhost:8000>: **Pots**,
**To review** and **Setup & accounts**, plus the older dashboards under **History**. Setup
also has a form that sends a test Apple Pay tap exactly as the Shortcut does.

Running without Docker (from `backend/`): `pip install -e .`, then
`python -m app.cli ...` and `uvicorn app.main:app --port 8000`. For the web app
in development, run `npm run dev` in `frontend/` and open <http://localhost:5173>.

### Lunch Flow quirks seen with Chase

- Transfers carry their reference in Lunch Flow's `merchant` field; the backend
  joins it back as `From J SMITH - RENT AND BILLS`, the same as on statements.
- Salary arrives as `Credit` with the payroll reference as the merchant, so a
  categorisation rule on that reference marks it as `Income`.
- During British Summer Time, Faster Payments made just after midnight are
  dated a day early (for example rent sent on the 1st shows on the last day of
  the previous month). Direct debits and card payments are dated correctly.

## 4. Make it reachable from your phone (Tailscale)

1. Install [Tailscale](https://tailscale.com/download) on the home machine and
   on your iPhone, and sign in to the same account on both.
2. On the home machine: `tailscale serve --bg 8000`. It prints an address like
   `https://budget-pi.tail1234.ts.net`. Only devices on your tailnet can reach it.
3. In the Tailscale iPhone app, turn on **VPN On Demand** so the Shortcut can
   reach the server without you opening Tailscale first.
4. Check from the phone's browser: `https://<your-address>/api/health` should
   say `{"status":"ok"}`.

Do not forward port 8000 on your router.

People you invite need to reach this address too. On Tailscale, that means
sharing this machine with them from your Tailscale admin page.

Sign-in allows 30 tries a minute from one address. Behind Tailscale Serve or
another proxy, everyone can look like one address. If people get "Too many
tries", set `FORWARDED_ALLOW_IPS` in `backend/.env` to your proxy's address, so
Pots counts each person separately. Never set it to `*` if the port can be reached
without going through the proxy.

## Moving an older install to accounts

An install from before accounts keeps all its data. It becomes the first account.

1. Back up the `data/` folder.
2. Set `PUBLIC_URL` and `SECRET_KEY` in `backend/.env`, as in step 2.
3. Rebuild and start it, then open the link in `docker compose logs api` and make
   your passkey. Until you do, nobody can open the web app.

The iPhone app, its widgets and the Apple Pay Shortcut keep working with the
tokens they have. `LUNCHFLOW_API_KEY` moves into your account, after which you
can delete it from `backend/.env`. Without a `SECRET_KEY` it stays where it is and
still works.

## 5. The Apple Pay Shortcut

In the **Shortcuts** app on the iPhone:

1. **Automation** → **+** → **Transaction** (called **Wallet** on newer iOS).
2. Pick your **Chase**, **Amex** and **Barclaycard** cards, choose **Run
   Immediately**, then **Next** → **New Blank Automation**.
3. Add **Get Contents of URL**:
   - URL: `https://<your-address>/api/app/taps`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer <your token>`. Make one under **Phones** on
     **Setup & accounts**; it's shown once
   - Request Body: **JSON** with three Text fields:
     `amount` = *Shortcut Input → Amount*,
     `merchant` = *Shortcut Input → Merchant*,
     `card` = *Shortcut Input → Card or Pass* (its name)
4. Add **Get Dictionary Value**: key `message`, from *Contents of URL*.
5. Add **Show Notification** with *Dictionary Value*.

Pay for something small: a notification like "Eating out: £703.90 left this
month" confirms it works. Make sure the card names in Wallet contain "chase"
for the Chase card (that is how its taps are matched to the bank), or change
`wallet_cards` in `seed.json`.

Known limits of the Wallet trigger: it fires on tap-to-pay, including some
declined payments (delete those from the app or let them expire); online and
in-app Apple Pay purchases may not trigger it; refunds never do.

## Phone API

All routes need `Authorization: Bearer <token>`, from **Phones** on **Setup &
accounts**. A token opens one account, and only these routes.

| Method and path | Purpose |
| --- | --- |
| `GET /api/app/pots?month=YYYY-MM` | Pots with budget, spent, pending, money in, remaining, pace status (payments of a quarter of the budget or more count as upfront and are left out of the pace), and the categories with money that month but no pot (`categories_without_pot`; give one a pot with `PATCH /api/categories/{id}` `{pot_id}`) |
| `POST /api/app/refresh` | Pull from Lunch Flow now (at most every 2 minutes), then pots |
| `GET /api/app/pots/{id}/items` | This month's transactions and taps in a pot |
| `GET /api/app/to-sort` | This month's payments waiting in To review (not confirmed); older app versions |
| `GET /api/app/review` | To review as on the web: every month, grouped by merchant, always-reviewed, money in |
| `GET /api/app/categories` | Categories you can choose (hidden ones left out) |
| `POST /api/app/review/confirm` | Confirm a merchant's group: `{merchant_id, category_id}` |
| `POST /api/app/payments/{id}/confirm` | Confirm one payment's suggestion |
| `POST /api/app/payments/{id}/label` | Choose a category: `{category_id, scope}` (one, future, payer_amount, past_and_future) |
| `POST /api/app/merchants/{id}/always-review` | Ask about every payment from this merchant |
| `PUT /api/app/transactions/{id}/pot` | Move a transaction to a pot; `save_rule` adds a rule for that payer |
| `PUT /api/app/transactions/{id}/month` | Count a transaction in another month's pots (`{"month": "2026-04"}`; `null` puts it back). Charts keep the real date |
| `POST /api/app/taps` | Called by the Shortcut |
| `PUT /api/app/taps/{id}/pot`, `DELETE /api/app/taps/{id}` | Fix or remove a tap |
| `PUT /api/app/pots` | Edit pots: save several budgets at once (`{"budgets": [{"pot_id", "monthly_budget"}]}`). `?month=` is this month (default) or next; the budgets apply from that month on, except in months set separately. Past months keep theirs (422) |
| `PUT /api/app/pots/{id}` | Change one pot's budget from this month on |
| `POST /api/app/pots` | Add a pot (`{"name", "monthly_budget", "categories": [names]}`); its budget starts this month |
| `PATCH /api/app/pots/{id}` | Rename, set its categories exactly, or `make_default` (with `replace_default` when another pot is the default; 409 otherwise) |
| `PUT /api/app/pot-order` | `{"pot_ids": [...]}`: every pot once, in the new order |
| `DELETE /api/app/pots/{id}` | Remove a pot; its categories, payments, split parts and rules go to the default pot (which can't be removed) |
| `GET /api/app/accounts` | Linked accounts, balance, last sync, errors |
| `DELETE /api/app/this-phone` | Sign this phone out: its token stops working |

The phone app gets its token by signing in through the browser. It opens
`/phone-sign-in`, and once the person agrees there, `POST /api/account/phone-codes`
makes a code that works once, for two minutes. The app swaps it for a token at
`POST /api/auth/phone`, with a secret only that phone has.

## Keeping personal data out of git

The repo is public. Statements, databases, `backend/seed.json` and
`data/labelling/decisions.json` are git-ignored. A pre-commit check
(`scripts/check_personal_data.py`) blocks a commit that adds data files, or
lines that look like card numbers, sort codes, IBANs, NI numbers or email
addresses. Turn it on once per clone:

```bash
git config core.hooksPath .githooks
```

List your own names, payees and account references in `.personal-terms`
(git-ignored, one regex a line) and the check blocks those too. Use made-up
values in tests and docs. For a false alarm: `git commit --no-verify`.
