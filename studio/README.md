# Kinetic Policy Studio

[Browser projects and private replay](PROJECTS.md) · [Open Studio](https://kinetic-policy-studio.vercel.app/studio)

This guide covers the private service. Use the project guide for the hosted workspace and portable .kproject runs.

The full application combines the Kinetic reviewer, training service, saved runs, Python client and offline trainer. Keep the separate guest reviewer for installations where no uploads or server training are wanted.

## Start with a recording

Go to **Train a policy**. Choose your file or a LeRobot folder, paste a public Hugging Face dataset ID, or choose **Train on UR5 recordings** to use six-axis arm demonstrations with saved Sarvam evidence. The two models train in the background. The reviewer also has **Prepare split → Train a policy from this split** when both partitions contain data. This transfers a split ZIP including review notes to the training service after confirmation. Video is excluded from this handoff. A draft includes pending episodes only when explicitly selected.

Open **Held-out actions** to compare predictions with the logged commands. Switch channels, scrub the trace, and examine the learning curves. **Test both policies** reloads the two models on the server and checks their actions on the recorded sample. Download the ZIP before the workspace expires. The workspace key grants read, inference and deletion access. Save it privately via **Workspace → Reveal workspace key** to continue on another device. The key expires after 30 days without reconnecting. Results expire seven days after submission. A workspace is a private collection of runs, separate from browser-only reviews. Use **Projects → Back up** to move a review.

**Offline trainer** downloads one HTML file that can be opened directly in a current desktop Chrome browser. It embeds Python, NumPy and the same training implementation. It processes CSV and JSONL on the device and works without a server. Train on all 53 UR5 episodes using saved review decisions or turn off the holds to measure motion filtering alone. The six-recording CSV is a separate example without review decisions. It does not call Sarvam or access Hugging Face. Offline limits are 16 MiB, 50,000 rows and 2 million combined numeric values. Save the results before closing the tab.

## Inputs

Each episode needs ordered numeric robot states and corresponding demonstrated actions. Supply at least two independent recording groups. Keep segments from one original recording in the same group. A default grouped split uses seed 42. A complete explicit split takes priority. Only the numeric states condition the policy. Videos by themselves are insufficient.

- In CSV, use columns such as `episode_index,frame_index,state_0,state_1,action_0`. Use contiguous axis indices from zero. For a table with custom headers use **Choose CSV columns** and select one episode identifier and numeric state and action roles. Review the suggestions. Source order defines channel order. Mapped episode IDs are renumbered by appearance with a lookup in the metrics file. A timestamp column in seconds or fps is recommended. Without timing information the reader assumes 30 Hz.
- Every line of JSONL may look like `{"episode_index":4,"frame_index":0,"state":[0.1,0.2],"action":[0.25]}`. Parquet also supports array fields including observation.state. Use a group column if multiple episodes came from one recording.
- Choose a raw LeRobot v2.1 or v3.0 folder with meta and data. A prepared field directory or Kinetic split ZIP works too. The folder picker omits MP4s unless new labeling is requested. A prebuilt ZIP is sent as supplied. Remove unrelated data first.
- Public LeRobot repositories can be supplied as `owner/repo` or a dataset URL. The service resolves and records a commit before fetching metadata and telemetry. Append @ and a full commit to pin a revision. No tokens, repository scripts or Hub videos are used. Hub limits are 256 MiB and 256 selected files.
- Hosted uploads are limited to 1 GiB compressed, 2 GiB expanded, 16,384 files, 500,000 rows, 10,000 episodes, 128 channels per vector and 20 million combined values. Individual runs time out at 20 minutes. Split large datasets by complete source recordings.

## What you receive

Both checkpoints are four-frame state-history behavior cloning policies with a 64-unit hidden layer and linear skip. The unfiltered fit uses all training rows. The curated fit omits episodes on hold and trims unchanged command runs after approximately half a second. The controls share a fixed, untouched validation set. The score is mean absolute error per action channel normalized by the unfiltered training scale, then averaged. Compare it to the constant training-mean baseline. Repeated commands can be intentional. More filtering can raise the error. Recorded states can closely match target positions. Low action error does not demonstrate closed-loop task success.

The ZIP contains `policy.npz` (curated), `unfiltered.npz`, `predict.py`, `model-card.md`, `metrics.json` and `SHA256SUMS`. Check the extracted folder with `shasum -a 256 -c SHA256SUMS`. With Python and NumPy installed run `python predict.py policy.npz --input metrics.json`. Supply a JSON list of consecutive state vectors in the exact channel order in metrics.json for other predictions. Reset history between episodes. The service never commands hardware. Validate controllers, physical constraints and safety independently before any hardware use.

## Host the application

This package is for a single Docker host with a persistent volume. Visitors need only a browser. The hosting operator needs Docker Compose. Extract the ZIP, including the hidden .runtime directory. Check `shasum -a 256 -c SHA256SUMS` in the extracted root. Run `docker compose up --build -d` there and visit [Policy Studio](http://127.0.0.1:4181/train). The first build downloads dependencies. Use `docker compose down` to stop while keeping the data volume. The container is non-root. It uses a read-only app filesystem and writes private state to /data. Keep exactly one service process per volume. Do not serve the extracted directory as a static website.

For an external host, set KINETIC_ORIGIN to the exact HTTPS origin without a trailing slash. Place a TLS proxy in front of the loopback listener, preserve the Host header and media ranges, and support streaming uploads up to the selected size. Enforce request throttling, upload limits and timeouts at that boundary. GET /healthz returns ok. Verify the public site and its data retention policy before inviting people. Set a volume quota and encrypted storage. The service accepts anonymous sessions. It has no billing, identity verification, replicated storage or multi-host scheduling. Limit access to trusted users until the operator has reviewed isolation for uploaded media and capacity under load. Standalone service limits count raw upload size in the queue separately from model storage.

Run data includes submitted names, metrics with sample state/action vectors, semantic decisions and checkpoints. By default the service removes uploaded inputs at completion. **Save this dataset** retains a successful original upload, including any supplied video ZIP, in the server workspace for seven days. The cap for retained datasets is 2 GiB per workspace. Deleting the parent run removes its upload. Refit runs use the same bytes and column choices after a checksum check, without new provider requests or a second retained input. Each result has its own expiry. The worker removes temporary crops and provider caches after processing. Interrupted work is cleaned on service restart. The service stores hashed access keys and private run metadata. Keys and ZIPs should never be shared publicly. A key is a bearer credential, with no email reset. The running storage volume is not included in the package.

## Managed Sarvam

Off by default. The three bundled examples reuse verified saved predictions for free. To enable new requests the operator sets KINETIC_MANAGED=1 and supplies SARVAM_API_KEY through the deployment environment, outside this package. This spends the operator's credits. Restrict access and set a provider-side budget first. Only when a visitor explicitly opts in are selected crops, instructions, observations and proposals sent to Sarvam. A camera crop can contain people and private information. Obtain permission to share it.

Use local camera ZIPs or folders with supported 30 Hz UR5 two-object tabletop sorting or SO-101 single-cube placement. Include complete recording pairs. Start with up to eight UR5 episodes or sixteen SO-101 episodes. Grips and retries count toward the limit. The default is three reserved managed runs per rolling day per server, configurable with KINETIC_LIVE_DAILY. By default each run reserves at most 96 attempts and ₹3 in estimated charges. For a larger camera dataset an operator can opt into KINETIC_LABEL_PROFILE=extended and explicitly set KINETIC_LABEL_MAX_CALLS (up to 288) and KINETIC_LABEL_LIMIT_INR (up to ₹10 in non-refundable attempt reservations). The labeler also enforces a separate estimated usage cap of ₹9 or the lower host limit. Changing the profile alone retains the defaults. Set KINETIC_LIVE_DAILY=1 for a single reserved run per day. Actual provider billing can vary. The worker rejects oversized plans. Uploaded files cannot replace the trusted runner or choose a provider endpoint. Clef, 105B, 105B Conversations, Prism and EmbeddingGemma 2 contribute to labels, checks and comparisons. Unsupported proposals can exclude training episodes. Validation retains every frame.

## Python and HTTP

Download the Python wheel in **API & Python**. Use Python 3.10+ and `python -m pip install kinetic_policy_client-1.1.0-py3-none-any.whl`. For an existing workspace set KINETIC_KEY privately. KINETIC_URL defaults to the local server. The wheel itself has no third-party dependencies.

```python
from kinetic_client import Client
client = Client()
run = client.train("example:ur5")
scores = run.metrics()
actions = run.predict(scores["preview"]["states"][:5])
run.download("policies.zip")
```

Replace the example with a file, a folder, or `hf:Z0217/so101-pick-cube-dataset`. Use `client.submit(...)` for background execution, then `run.wait()`. For example, `client.train("measurements.csv", columns="esaf", save=True)` maps episode, state, action and frame and keeps the upload for `run.retrain(epochs=40).wait()`. The default prediction model is curated. Use `run.predict(rows, model="unfiltered")` for the other checkpoint.

The API schema is at /openapi.json. Use X-Kinetic with value 1 for all writes. POST /v1/session to create a cookie session, then POST /v1/key with that cookie to retrieve its bearer key. Alternatively use the Authorization header with Bearer followed by a workspace key. POST /v1/runs?format=csv with the raw file body and Content-Length, or POST /v1/runs?source=example:ur5 with an empty body. Poll GET /v1/runs/{id}. When ready, GET the /metrics or /bundle suffix. POST /predict with a JSON states matrix of 1–512 rows. POST /cancel stops an active job. DELETE /v1/runs/{id} removes a finished run. Inputs are not stored for automatic retries.

## Data attribution

Adapted from [EvntCN](https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj), [Z0217](https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset) and [Luc Salommez](https://huggingface.co/datasets/lsalomme/so101-d1v1-cube-pick-place) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Kinetic flattened numeric telemetry, resized footage and generated proposed labels and offline evaluations. These are recorded demonstrations. No hardware success rate is claimed.
