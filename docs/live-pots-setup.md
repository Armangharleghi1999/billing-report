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
- **Other money in** is added to a pot by an income rule (payer, optional
  exact amount, or a keyword in the reference). Anything no rule covers waits
  in the "to sort" list.

## 1. Pick the home machine

Any always-on machine with Docker works: a Raspberry Pi 4/5 (64-bit OS), a
laptop that never sleeps, or the home PC. Turn on disk encryption
(FileVault / BitLocker / LUKS): the database holds your transactions.

## 2. Configure

```bash
git clone https://github.com/Armangharleghi1999/billing-report
cd billing-report
cp backend/.env.example backend/.env       # then paste your Lunch Flow API key
cp /path/to/seed.json backend/seed.json    # your personal pots and rules (git-ignored)
mkdir -p data
# Optional: start from your existing database (keeps your categorisation rules)
cp backend/data/spending.db data/spending.db
```

## 3. Start and set up

```bash
docker compose up -d --build
docker compose exec api python -m app.cli lunchflow-check   # card payments should say OUT
docker compose exec api python -m app.cli setup seed.json   # pots, rules, first sync
docker compose exec api python -m app.cli create-device "iPhone"   # copy the token
docker compose exec api python -m app.cli pots              # what's left this month
```

If `lunchflow-check` shows your spending as `IN`, set
`LUNCHFLOW_OUTFLOW_NEGATIVE=false` in `backend/.env` and run
`docker compose up -d` again.

Running without Docker (from `backend/`): `pip install -e .`, then
`python -m app.cli ...` and `uvicorn app.main:app --port 8000`.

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

## 5. The Apple Pay Shortcut

In the **Shortcuts** app on the iPhone:

1. **Automation** → **+** → **Transaction** (called **Wallet** on newer iOS).
2. Pick your **Chase**, **Amex** and **Barclaycard** cards, choose **Run
   Immediately**, then **Next** → **New Blank Automation**.
3. Add **Get Contents of URL**:
   - URL: `https://<your-address>/api/app/taps`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer <your device token>`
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

All routes need `Authorization: Bearer <device token>`.

| Method and path | Purpose |
| --- | --- |
| `GET /api/app/pots?month=YYYY-MM` | Pots with budget, spent, pending, money in, remaining, pace status |
| `POST /api/app/refresh` | Pull from Lunch Flow now (at most every 2 minutes), then pots |
| `GET /api/app/pots/{id}/items` | This month's transactions and taps in a pot |
| `GET /api/app/to-sort` | Money in with no pot, and spending no rule recognised |
| `PUT /api/app/transactions/{id}/pot` | Move a transaction to a pot; `save_rule` adds an income rule for that payer |
| `POST /api/app/taps` | Called by the Shortcut |
| `PUT /api/app/taps/{id}/pot`, `DELETE /api/app/taps/{id}` | Fix or remove a tap |
| `PUT /api/app/pots/{id}` | Change a pot's monthly budget |
| `GET /api/app/accounts` | Linked accounts, balance, last sync, errors |
