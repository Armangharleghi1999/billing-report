#!/usr/bin/env bash
# A throwaway backend for trying the web app, away from your real data.
#
#   scripts/sandbox/run.sh seed            # (re)build the made-up database
#   scripts/sandbox/run.sh serve           # API on http://localhost:8100
#   scripts/sandbox/run.sh copy            # serve a temporary copy of data/spending.db instead
#   API_TARGET=http://localhost:8100 npm --prefix frontend run dev -- --port 5180
#
# Open http://localhost:5180 and pick a person under "Sandbox: sign in as".
# Set PUBLIC_URL to open it at another address.
#
# The sandbox never syncs with Lunch Flow, ignores the real API key and keeps
# its files in SANDBOX_DIR (default: your temp folder), never in data/.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
dir="${SANDBOX_DIR:-${TMPDIR:-${TEMP:-/tmp}}/pots-sandbox}"
mkdir -p "$dir"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) dbdir="$(cygpath -m "$dir")" ;; *) dbdir="$dir" ;; esac
py="$repo/backend/.venv/Scripts/python.exe"; [ -x "$py" ] || py="$repo/backend/.venv/bin/python"

# Each has its own folder, because the sign-in database sits next to it.
which="made-up"
[ "${1:-}" = "copy" ] && which="copy"
mkdir -p "$dir/$which"

export DATABASE_URL="sqlite+aiosqlite:///$dbdir/$which/spending.db"
export SYNC_ENABLED=false LUNCHFLOW_API_KEY="" APP_ENV=production
# Not yours: a bank key saved in a copy of your data can't be opened here.
export SECRET_KEY=only-for-the-sandbox
# Lets you sign in as a made-up person without a passkey. Passkeys work too, at this address.
export DEV_SIGN_IN=true PUBLIC_URL="${PUBLIC_URL:-http://localhost:5180}"
cd "$repo/backend"

case "${1:-serve}" in
  seed) "$py" "$here/seed_sandbox.py" ;;
  copy)
    # A read-only snapshot through SQLite's backup API, so a live write can't tear it.
    "$py" -c "import sqlite3,sys; s=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close(); s.close()" \
      "$repo/data/spending.db" "$dbdir/copy/spending.db"
    rm -f "$dir/copy/sign-in.db"
    "$py" "$here/seed_sandbox.py" add-person
    exec "$py" -m uvicorn app.main:app --host 127.0.0.1 --port "${PORT:-8101}" ;;
  serve) exec "$py" -m uvicorn app.main:app --host 127.0.0.1 --port "${PORT:-8100}" ;;
  *) echo "usage: $0 seed|serve|copy" >&2; exit 2 ;;
esac
