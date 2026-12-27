#!/bin/sh
# Build locally without reading any operator artifacts into the distribution.
set -eu
cd "$(dirname "$0")/.."
npm run package:web
./node_modules/.bin/tsc -p studio/web
node studio/build.mjs
export SOURCE_DATE_EPOCH=1704067200
uv build --python 3.12 --wheel studio/sdk -o .runtime/studio-web
sh studio/offline/bootstrap.sh
python3 studio/package.py
