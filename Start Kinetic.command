#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo 'Install Node 22.13+ with npm, then reopen this launcher.'
  exit 1
fi
if curl -fsS --max-time 1 http://127.0.0.1:4173/api/status 2>/dev/null | grep -q '"configured"'; then
  echo 'Kinetic is already running at http://127.0.0.1:4173/'
  open 'http://127.0.0.1:4173/'
  exit 0
fi
if [[ ! -x node_modules/.bin/tsx ]]; then npm ci --no-audit --no-fund; fi
npm run build
echo 'Leave this Terminal window open to keep Kinetic running. Press Control-C to stop.'
(
  for i in {1..20}; do
    if curl -fsS --max-time 1 http://127.0.0.1:4173/api/status >/dev/null 2>&1; then
      open 'http://127.0.0.1:4173/'
      exit 0
    fi
    sleep 1
  done
) &
PORT=4173 npm start
