#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo 'Install Node 22.13+ with npm, then reopen this launcher.'
  exit 1
fi
exec node scripts/launch.mjs --source --open
