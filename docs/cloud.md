# Stateless policy fitting

The cloud endpoint fits two state-to-action policies from one LeRobot v2.1 or v3.0 recording collection. It calls Studio’s ingestion and training code. Both models use the same validation episodes. The curated training set trims repeated commands after half a second. Fitting here uses numeric telemetry, with no camera processing, operator approval or Sarvam credentials.

## Send a recording

`GET /api/fit` reports the accepted sources and limits. Use a same-origin browser request for training. The browser sets `Origin` and `Host`. The example fetches a public [SO-101 dataset](https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset).

```js
const response = await fetch('/api/fit', {
  method: 'POST',
  headers: {'X-Kinetic':'1', 'Content-Type':'application/json'},
  body: JSON.stringify({kind:'hf', source:'Z0217/so101-pick-cube-dataset'})
})
if (!response.ok) throw Error((await response.json()).error)
const archive = await response.blob()
```

Public datasets must be ungated and use `owner/dataset` or `owner/dataset@40hex`. The downloader resolves a commit, checks file digests and fetches approved metadata and telemetry paths over HTTPS. The result records the resolved revision. It never runs repository code or downloads videos.

The Cloud Fit page can open the original dataset ZIP up to 512 MiB. The browser rebuilds a smaller ZIP from the supported metadata and data paths before submission. Camera files and unrelated documents stay on the device. The API limits below apply to the rebuilt ZIP.

For private material, submit only data you have permission to send to the hosting service. Use `{kind:'zip', data:'…'}` with standard base64 of a single ZIP. Zip the `meta/` and `data/` directories together. Include `meta/info.json`, episode indexes, task dictionaries, any segment tags identifying shared recordings and all matching Parquet shards. A single enclosing folder is allowed. Remove videos, hidden files, scripts and README files. The archive accepts stored or DEFLATE compression and JSON, JSONL or Parquet members. The result records the upload’s SHA-256 digest.

## Review and refit

The metrics include a training-only episode index and a snapshot identity. An optional review object contains that exact snapshot and up to 20 decisions. A decision includes an episode ID, language code, action (keep or hold), original operator note, instruction and optional procedure excerpt. The browser resubmits the pinned Hugging Face revision or original ZIP. The worker recomputes the source-disjoint split and checks the digest or revision before applying holds. Labels, including a native-language correction without translation, are exported in review.json. Validation records cannot be edited. The cloud UI shows both recorded cameras for the reference UR5 revision when the training ID and frame count match. For other data, reviewers can select a local MP4 or WebM per episode. They must confirm the file matches their episode. This video never enters the fit request. Changing episodes clears the clip, correction, excerpt and confirmation. The source procedure can be reused across episodes.

The UI checks a reselected archive against the original digest before uploading it. Removing all decisions refits the original pinned source without overrides. The result must contain the requested decisions and match the previous split. [Run the two-dataset check and replay downloaded policies](hosted-results.md).

## Limits and results

| Resource | Limit |
|---|---:|
| ZIP before base64 encoding | 2,800,000 bytes |
| Metadata and telemetry | 128 files, 12 MiB expanded |
| Total Parquet column sizes before compression | 40 MiB |
| Episodes | 2–500 across at least two recording groups |
| Rows | 30,000 |
| Channels | 32 states and 32 actions |
| Training | 6 epochs per model, seed 42 |
| Download | 4,000,000 bytes |

Success returns `application/zip` and an `X-Checksum-SHA256` header. The ZIP includes `policy.npz`, `unfiltered.npz`, `model-card.md`, `metrics.json`, `predict.py` and `SHA256SUMS`. The metrics include the split, actual states and actions for a preview, predictions and errors. Treat the ZIP as sensitive. To replay the preview with NumPy installed, run `python predict.py policy.npz --input metrics.json` in the extracted folder. Errors measure agreement with recorded actions. Physical task success and safety remain untested.

Application errors return JSON with an `error` string. A busy instance returns HTTP 429. A host can reject oversized requests or terminate a timed-out function before the application can respond.

## Deployment

Use Python 3.12 with `numpy==2.2.6` and `pyarrow==20.0.0`. Bundle `studio/__init__.py`, `studio/cloud.py`, `studio/ingest.py`, `studio/policy.py` and `studio/predict.py`. The Vercel entry point in `api/fit.py` uses `from studio.cloud import serverless as app` to accept ASGI body chunks. A WSGI adapter is also available. For a standard Python HTTP server, import the `handler` class. See [Vercel’s Python runtime](https://vercel.com/docs/functions/runtimes/python) and [function limits](https://vercel.com/docs/functions/limitations).

Allow at least 60 seconds for an invocation. The downloader has a 32-second budget. Training checks a 48-second elapsed-time budget at progress milestones. These checks cannot interrupt an active native library call. Set a hard limit at the host.

Requests use fresh temporary directories removed on return or handled failure. No application database, durable queue, user account, or background subprocess is needed. Host-level retention and logs remain subject to the deployment configuration. The same-origin guard prevents cross-site browser submissions. Non-browser clients can set arbitrary headers. Apply authentication or rate limits at the hosting boundary where needed. The single-fit semaphore applies independently to each worker.

Run the isolated HTTP and WSGI tests from the project root.

```sh
uv run --python 3.12 --with numpy==2.2.6 --with pyarrow==20.0.0 python -B -m unittest studio.tests.test_cloud -v
```
