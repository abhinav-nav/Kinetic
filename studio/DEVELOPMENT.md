# Developing Policy Studio

Use Node 22.13+, uv, Python 3.12, npm, FFmpeg and Chrome. Run the following commands from the repository root.

```sh
npm ci
sh studio/release.sh
uv run --python 3.12 --with-requirements studio/requirements.txt python -m studio.launch
```

The full app opens at [Policy Studio](http://127.0.0.1:4181/train). In the checkout the default training store is .runtime/studio. The deployment archive is .runtime/Kinetic-Policy-Studio.zip. Extract it into a clean folder before building the container. The prebuilt package already includes browser assets and dependencies for the offline trainer. Read [the host guide](README.md) for operator configuration.

Run these tests from the repository root after building. Use an isolated store for the browser suite. The suite starts independent guest sessions and never needs provider credentials.

```sh
uv run --python 3.12 --with-requirements studio/requirements.txt python -B -m unittest discover -s studio/tests -v
node studio/tests/standalone.mjs .runtime/Kinetic-Train.html
npm run test:web
KINETIC_PORT=4193 KINETIC_STORE="$PWD/.runtime/studio-qa" uv run --python 3.12 --with-requirements studio/requirements.txt python -m studio.launch
```

While the test host is running, execute `node studio/tests/browser.mjs` in another terminal. Set KINETIC_FOLDER_TEST to a local public LeRobot snapshot to test direct folder intake. The browser test uses Chrome via playwright-core. Close the QA service when finished. Keep training state, credentials, browser backups, untrusted media and paid provider traces out of Git.

The Studio package is independent of the read-only web reviewer. The standalone HTML embeds a pinned Pyodide runtime, NumPy, import helpers, policy training code and a six-episode UR5 sample. Its standalone test runs without network access. The production Dockerfile uses FastAPI, NumPy, PyArrow, FFmpeg and a Node runtime for managed labeling. The web app reads features from the serving edition. There is no cloud provider lock-in.

## Static deployment

After `sh studio/release.sh`, run `python3 studio/static.py`. The output in `.runtime/kinetic-policy-studio` is a self-contained reviewer and browser trainer with a Vercel routing file. Deploy only that directory. The homepage links to `/train`, which embeds the public reference, two resized wrist recordings, Python and NumPy. Local training uses no provider key, server jobs, API uploads or paid labeling. The camera ZIP workflow in the filmed run uses the separate full service.
