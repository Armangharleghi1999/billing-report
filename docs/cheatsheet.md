# Cheatsheet

Every command here runs from the repository root unless it says otherwise.
`docker compose …` commands need the app running in Docker. The same
`python -m app.cli …` commands work without Docker from `backend/`, with
its virtual environment active.

## Docker

| Do this | Command |
|---|---|
| First start, or start after a pull | `docker compose up -d --build` |
| Start / stop | `docker compose start` / `docker compose stop` |
| Stop and remove the container (your data stays in `data/`) | `docker compose down` |
| Follow the logs | `docker compose logs -f api` |
| Is it up? | `curl http://localhost:8000/api/health` |
| A shell inside the container | `docker compose exec api sh` |
| Pick up changes to `backend/.env` | `docker compose up -d` |

### Rebuild from scratch, with a backup first (Windows, Docker Desktop)

`scripts/restart-docker.ps1` starts Docker Desktop if it isn't running, clears
the build cache and rebuilds with no cache. It then stops the app, copies
everyone's data to `data/backups/before-restart-<time>/` (it keeps the last 10) and starts the new image. Finally it waits until the app
answers.

| From | Command |
|---|---|
| Explorer | double-click `scripts\restart-docker.cmd` |
| PowerShell | `powershell -ExecutionPolicy Bypass -File scripts\restart-docker.ps1` |
| Git Bash or WSL | `scripts/restart-docker.sh` |
| Faster: keep the build cache | add `-KeepCache` to any of the above |

### Back up and restore by hand

```bash
docker compose stop
b=data/backups/$(date +%F); mkdir -p "$b"
cp -r data/spending.db data/sign-in.db data/accounts "$b"/     # back up
cp -r data/backups/<date>/. data/                              # or restore
docker compose start
```

Stop the app first, so a sync can't write halfway through the copy. `accounts/`
is only there once someone else has joined. Keep the three together:
`sign-in.db` says who each account belongs to, and without it nobody can sign in.
Keep a copy of `SECRET_KEY` too, or saved bank keys have to be added again.

## The app's command line

Prefix each command with `docker compose exec api` when the app runs in
Docker. Without Docker, run it from `backend/` as shown.

| Do this | Command |
|---|---|
| Make a link for a new account | `python -m app.cli invite "Jo"` |
| Make a link for someone who lost their passkey, or for yourself | `python -m app.cli passkey-link "Alex"` |
| List the accounts | `python -m app.cli accounts` |
| Use another account than the first, with any command below | `python -m app.cli --account "Jo" pots` |
| Let a phone in (the token is shown once; also on Setup & accounts) | `python -m app.cli create-device "iPhone"` |
| List phones / remove one | `python -m app.cli list-devices` / `python -m app.cli revoke-device <id>` |
| What's left in each pot | `python -m app.cli pots` or `python -m app.cli pots 2026-11` |
| Check the Lunch Flow connection and its +/- sign | `python -m app.cli lunchflow-check` |
| Sync with Lunch Flow now | `python -m app.cli sync` |
| Load pots, merchants, rules and card names from a file | `python -m app.cli seed seed.json` |
| First-time setup: seed, sync, seed again | `python -m app.cli setup seed.json` |
| Show or set the names on your accounts (to spot transfers to yourself) | `python -m app.cli owner-names` / `python -m app.cli owner-names "A SMITH"` |
| Labelling coverage and how much waits for review | `python -m app.cli labelling-eval` |
| Write a sample to check by hand / score against it | `python -m app.cli labelling-eval --sample 300` / `--gold data/gold/gold-set.csv` |

The Docker image leaves out `backend/seed.json`. Copy it in before
`seed` or `setup`:

```bash
cp backend/seed.example.json backend/seed.json    # then edit it
docker compose cp backend/seed.json api:/app/backend/seed.json
docker compose exec api python -m app.cli setup seed.json
```

## Sandbox

The sandbox serves a database of made-up payments on port 8100. It doesn't
sync with Lunch Flow, and lets you sign in as a made-up person without a
passkey. Use it to try changes without touching your real data. It keeps its files in your temp folder, or
in `SANDBOX_DIR` if set, and refuses to use `data/`.

```bash
scripts/sandbox/run.sh seed     # build (or rebuild) the made-up database
scripts/sandbox/run.sh serve    # API on http://localhost:8100
API_TARGET=http://localhost:8100 npm --prefix frontend run dev -- --port 5180
                                # web app on http://localhost:5180: pick a person to sign in as
scripts/sandbox/run.sh copy     # serve a read-only snapshot of data/spending.db on :8101
```

On Windows, run these from Git Bash. By default the Vite dev server sends
`/api` to `http://localhost:8000`, which is your real app if Docker is
running. `API_TARGET` points it somewhere else.

## Development

| Do this | Command |
|---|---|
| Backend tests (from `backend/`) | `python -m pytest` |
| One backend test file | `python -m pytest tests/test_analytics.py -q` |
| Frontend tests (from `frontend/`) | `npm test` |
| Frontend type check | `npx tsc --noEmit` |
| Build the web app (the API then serves it on :8000) | `npm run build` |
| Block personal data in commits (once per clone) | `git config core.hooksPath .githooks` |
| Run the personal data check by hand | `python scripts/check_personal_data.py` |
| Rebuild the UK merchant list after editing `scripts/merchant_list/*.txt` | `python scripts/build_merchant_list.py` |
| Only validate the merchant list | `python scripts/build_merchant_list.py --check` |

The personal data check blocks a commit that adds a data file (a database,
statement, `.env` or seed), or a line that looks like a card number, sort
code, IBAN, National Insurance number or email address. It also blocks lines
matching your own terms in `.personal-terms` (git-ignored, one regex a line).

## Phone app

From `mobile/`, after `npm install`. [mobile/README.md](../mobile/README.md) has the
rest, with the iPhone and Expo's cloud builds.

| Do this | Command |
|---|---|
| Run it on an Android emulator or phone | `npx expo run:android` |
| Build an Android app to install | `npx expo prebuild -p android`, then `./gradlew assembleRelease` in `android/` |
| Make the iPhone project (on a Mac) | `npx expo prebuild -p ios` |
| Type check and tests | `npm run typecheck` / `npm test` |

## The earlier SwiftUI iPhone app (on a Mac)

```bash
brew install xcodegen
cd ios
xcodegen                      # again after every pull
open BudgetPots.xcodeproj
```

Set `BUNDLE_ID_BASE` and your signing team first. All the steps are in
[ios/README.md](../ios/README.md).

## Where things live

| What | Where |
|---|---|
| The first account's payments and pots | `data/spending.db` |
| Everyone else's | `data/accounts/` |
| Names, passkeys, invites and phone tokens | `data/sign-in.db` |
| All of those without Docker | `backend/data/` |
| Backups | `data/backups/` |
| Settings and secrets | `backend/.env` (from `backend/.env.example`) |
| Your pots and rules to load | `backend/seed.json` (from `backend/seed.example.json`) |
| API docs, when running | <http://localhost:8000/docs> |
