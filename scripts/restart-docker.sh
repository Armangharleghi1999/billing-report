#!/usr/bin/env bash
# Rebuild the app image from scratch and restart it, from WSL or Git Bash.
# Hands over to restart-docker.ps1 (Docker Desktop runs on Windows), so the
# two never drift apart. Pass -KeepCache for a faster rebuild:
#
#     scripts/restart-docker.sh
#     scripts/restart-docker.sh -KeepCache
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/restart-docker.ps1"

if command -v wslpath >/dev/null 2>&1; then
    script="$(wslpath -w "$script")"
elif command -v cygpath >/dev/null 2>&1; then
    script="$(cygpath -w "$script")"
fi

exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$script" "$@"
