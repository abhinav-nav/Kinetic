#!/bin/sh
# Run from the repository root. Only the build machine needs to fetch these dependencies.
set -eu
d=.runtime/studio-wasm
mkdir -p "$d"
npm install --prefix "$d" --ignore-scripts --no-audit --no-fund --save-exact pyodide@0.27.7
wheel=numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl
curl -fsSL --retry 2 -o "$d/$wheel" "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/$wheel"
curl -fsSL --retry 2 -o "$d/LICENSE-emscripten" https://raw.githubusercontent.com/emscripten-core/emscripten/3.1.58/LICENSE
curl -fsSL --retry 2 -o "$d/LICENSE-pyodide" https://raw.githubusercontent.com/pyodide/pyodide/0.27.7/LICENSE
curl -fsSL --retry 2 -o "$d/LICENSE-python" https://raw.githubusercontent.com/python/cpython/v3.12.7/LICENSE
(cd "$d" && shasum -a 256 -c <<'CHECKS'
620a78084fc7ca97c0b5dea9abf891f3ffcadfdbf305276f099c9c4e12fc1d86  LICENSE-emscripten
1f256ecad192880510e84ad60474eab7589218784b9a50bc7ceee34c2b91f1d5  LICENSE-pyodide
3b2f81fe21d181c499c59a256c8e1968455d6689d269aa85373bfb6af41da3bf  LICENSE-python
ebb61241d962b98b21597d7ce43b67668a6d5bab3acec4fbe958657320d7cd08  numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl
CHECKS
)
python3 studio/offline/make.py "$d" .runtime/Kinetic-Train.html
