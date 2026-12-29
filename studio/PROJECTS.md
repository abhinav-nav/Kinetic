# Kinetic Studio projects

[Open Studio](https://kinetic-policy-studio.vercel.app/studio) · [Start with episode 14](https://kinetic-policy-studio.vercel.app/studio?example=14) · [Disputed pick](https://kinetic-policy-studio.vercel.app/studio?example=20) · [SO-101](https://kinetic-policy-studio.vercel.app/studio?example=0)

A recording can look like a successful pick and still teach the wrong instruction. In UR5 episode 14, the earlier clip shows a grip of the red cylinder before its displacement. In episode 20, displacement alone does not establish that grip. Studio keeps that distinction visible all the way to the exported training set.

## Try it in three minutes

1. Open **The returning cylinder**. Scrub the grip frames and inspect the previous clip. Compare the two cameras.
2. Choose **Voice Agents**. Listen to the sample question. **Ask live with sample** sends it through Kinetic to Samvaad and uses one shared session when available. For a no-cost path, use the explicitly marked saved draft. The operator questions use generated Bulbul speech. The physical recordings are silent.
3. Copy the draft, inspect the procedure and check the proposed order. Confirm only after checking the evidence. Apply the decision. A new recording, edited wording or changed evidence needs a fresh confirmation.
4. Switch to **Disputed pick · 20**. The saved UR5 audit held eight training episodes. Inspect this hold and the previous clip. Try the saved correction with “place” in place of “return”. Confirm and apply it to release that hold. The validation partition stays locked.
5. Select **Train & compare** and train both policies. A one-time download supplies the Python and NumPy runtime. Inspect per-axis error, preview traces and the unfiltered and curated scores. Keep both policies. A language correction changes the labels file. An exclusion changes the curated training data.
6. Save in the browser to keep the run, or download its ZIP. The history tab opens past results and can restore a run's settings. Save before switching projects. Export a backup before clearing browser storage.

These policies estimate recorded actions from current and past state. The scores measure offline imitation, with lower normalized mean absolute error indicating closer agreement on held-out demonstrations. Physical performance, safety and rollout stability are untested.

## Bring your own robot

Start **[Upload dataset](https://kinetic-policy-studio.vercel.app/studio?new=1)** or **New project**. Click the name in the header to rename it. Drag files or a dataset folder into **Data**. The **Folder** button also works when your browser cannot drop directories. Keep the original folder name and layout when reconnecting. Open a saved project separately from its data. If you selected both together, choose **Keep project only**, open it, then reconnect the original files. Choose **Keep data only** to inspect the dataset independently. The [CSV](templates/assembly.csv) and [JSONL](templates/assembly.jsonl) templates are generated fixtures with four independent sessions at 20 Hz. They demonstrate the schema only.

| Input | Route and limits |
| --- | --- |
| CSV, JSONL, Parquet, Kinetic split | Processed on this device. Use at most 32 MiB of telemetry, 60,000 frames, 2 million state and action values in total, 500 episodes, 32 state and 32 action axes. Use consistent fields. For Parquet, choose self-contained browser-readable files with numeric vectors. For a Kinetic split the root partition tables and manifest are authoritative. |
| Hugging Face | An explicit conversion sends a public LeRobot ID to Kinetic on Vercel. Use owner/repo or owner/repo@ followed by a 40-character commit. The returned snapshot records the resolved revision. |
| LeRobot v2.1 or v3.0 | Select a folder or ZIP on Files or LeRobot. Studio accepts an archive up to 512 MiB, lists the files to send and separates camera clips locally. Only the selected metadata and Parquet go to Vercel after **Send for conversion**. Conversion accepts up to 30,000 frames, 2,800,000 compressed bytes, 128 files, 12 MiB expanded and a result under 4 MB. |
| Media only | Review recordings and notes on this device. Train after importing telemetry with measured states and actions. |
| Private worker | Run the [single-host service](README.md) for larger raw inputs. The raw ingestion limits are 1 GiB compressed, 500,000 rows and 128 channels per vector, subject to worker memory and other validation limits. A portable project retains the Studio limits. |

A LeRobot ZIP can include a README and camera footage. Check **Review files to send** before approving conversion. Use **Link episode videos locally** for per-episode MP4s under `videos/chunk-*/<camera>/episode_*.mp4`. A shared v3 video file can span multiple episodes, so Studio leaves it out of automatic matching. **Save telemetry ZIP** preserves the exact file sent for later reconnection. Metadata can contain task text and recording identifiers. Leave private datasets on device by importing compatible standalone Parquet shards directly and assigning the correct recording groups.

Map a distinct episode ID, state and action columns. Map timestamps in s, ms, us or ns and confirm the sample rate. Set the frame field to detect duplicate or missing indices. For split recordings, assign the same source group to all clips from one session. For unpartitioned custom data, Studio suggests the last fifth of sorted group names and lets you choose other validation groups before locking. Use at least two groups. Use three or more to experiment with holding a whole training recording. Training seed and epoch count do not reshuffle the split.

For JSONL, put one complete object on each line. Use each key once and keep the vector widths consistent across files. A nested state array and a separate field named `observation.state.0` can refer to the same channel. Keep only one representation. Studio reports the file and line for malformed records and inconsistent vectors. Quote long episode and recording IDs as strings for exact identifiers across browsers.

When a table has timestamps and no FPS column, Studio estimates the rate separately within each episode and suggests the median rate across recordings. Rows from different episodes can be interleaved. Keep the rows of each individual episode in order. If no rate can be detected, check the 30 Hz default before locking. Individual timestamp gaps must be within half a frame of the expected interval. Studio also checks each episode’s total duration against the selected rate, allowing a difference of one frame or 5%, whichever is larger. For recordings at different rates, resample them first or train separate projects.

To preserve an existing split, select `train` and `validation` (or `val`) files together, for example `train.jsonl` and `validation.jsonl`. Studio recognizes these exact base names in CSV, JSONL and Parquet. Confirm the recording IDs under **Provided split**. Use an explicit `split` column with `train` and `validation` values for other naming conventions. Keep episode IDs distinct across files. An empty file, a conflicting split label or a recording group spanning both partitions blocks the import.

**Remap as new version** keeps your validation groups when you rename channels or change their units. If you change which columns define episodes, groups or the split, check the new partition before locking it. When you reopen a saved project, **Train & compare** shows the newest run matching its settings and review. If none matches, it shows the latest result for the same dataset with a warning.

In **History**, **Open run** lets you inspect a result without changing the project. **Restore settings** applies that run’s settings, decisions and evidence list, keeps the workspace name and selects the corresponding policy download. Only files matching the restored evidence list stay linked. Reconnect any missing files before reviewing. Save to keep the restored settings.

Open **Robot & task** to choose a joint, Cartesian or mixed profile, explain the gripper, define objects, verbs, destinations, evidence and hold reasons and rearrange review sections. Units document the logged scale. Convert incompatible values upstream. The preset does not confer reference camera calibration on custom inputs.

Saving, exporting or leaving **Robot & task** applies your profile edits. If a change would clear review decisions, Studio asks for confirmation. Choose **Discard profile edits** to keep the existing settings and decisions.

In **Review**, choose **Go to decision**, check the evidence and click **Apply decision** before saving or exporting. An unapplied edit stays in the open episode. If you try to leave, cancel the prompt to keep editing. **Discard draft** restores the last applied decision. A saved relabel retains the operator correction and the reviewed instruction. Editing the operator text clears the old translation so you can check a fresh draft.

Attach local MP4 or WebM clips, short audio, text labels, photos or procedure PDFs. A filename such as `wrist_2_episode_000007.mp4` or `episode_7.txt` suggests episode 7, even when the name also contains a camera number. Kinetic compares digits as text, so long recording IDs stay distinct. If two labels differ only by leading zeros, assign the recording manually. Always check assignments before reviewing. Set the camera offset to the time in the video at which telemetry starts. The operator controls which evidence to send for review. Attach supported recordings in formats your browser can decode. Media files are limited to 256 MiB each, speech to 1–15 seconds and 4 MB, dubs to 10 seconds and Document AI to a 2.8 MB English image or PDF of up to four pages.

If several episodes use the same procedure, give each copy a distinct filename such as `episode_1.txt` and `episode_2.txt`. Kinetic flags identical content so you can check those assignments. Reconnect each copy under its original filename. A file with unique contents can still be moved or renamed.

For review without telemetry, select up to 500 distinct recordings. Each file starts an episode. To reopen a media project, select all the original recordings together. Studio checks their fingerprints and restores the saved order. You can include later attachments in that selection or reconnect them afterwards. If you removed an original from the evidence list, select just the original recordings in their original order first. Training requires state and action telemetry. Save the review before creating a new dataset version with telemetry, then reattach the relevant recordings.

For a local project, **Data → Export with original files** creates `kinetic-originals.zip`. Open this ZIP directly on another device. Studio checks the original paths, telemetry fingerprint, split and linked evidence before restoring the review. If you already extracted it, open `project.json` and select the entire `original` folder with **Folder**. An archive made after opening a portable project may contain only the connected attachments. Keep the `.kproject` file as well if you no longer have the raw measurements.

When reopening a saved project select the same original files, with their original names and folder layout. A digest or split mismatch blocks reconnection. Creating a new dataset version clears the previous decisions and attachments. **Import decisions** replaces decisions from a project with the same data, split, evidence and robot profile. The current name and training settings stay in place. Available versions and run archives belong to the local browser profile. Saving retains private sample rows. Anyone with access to the same browser profile can see them.

In a private window, saved work may disappear when you close the window. Download the project and policies before closing it. If this browser blocks saving or runs out of space, keep the tab open. The warning offers a download of settings and decisions. With a configured training dataset, **Download project with telemetry** also preserves the numeric data. After a fit, **Download latest policies** saves both checkpoints from the most recent run on that dataset. Download older runs from **History**. Keep your original recordings separately. If a training worker fails to start, close unused tabs and retry without refreshing.

When you open a portable `.kproject`, the telemetry is already connected. Choose **Data → Files** and select the original camera clips or other evidence in any order. **Reconnect by fingerprint** checks their contents and keeps the saved episode assignments, offsets and decisions. You can reconnect one clip at a time. If any file in a batch differs, the whole batch stays unlinked. Use **Attach evidence** for new files.

Studio identifies draft split ZIPs during mapping, training and in exported source details. These splits include unreviewed episodes. Studio reads the original tasks in the manifest and the root train and validation tables. The optional semantic proposals in the training folder stay separate from approved Studio decisions.

## Connections and privacy

New custom projects start in **Local only**. Reference examples offer a limited **Shared trial**. Under **Connections** choose **Personal keys** to provide your own credentials. Switching back never falls through to a personally billed call. Check consent again after editing credentials. The live tests may spend credits.

- Use the inference key for Dictate, Mayura, Document AI, dubbing, camera checks and Cowork. A Cowork analyst ID is optional. Creating one makes a private resource on the selected account. The analyst receives aggregate numerical scores.
- Voice Agents uses a separate key, organization, workspace, committed agent and version. Use a no-tool agent and the [reviewer instructions](../operator/reviewer.txt). Each question opens one session.
- Personal provider credentials stay in tab memory, pass through the same-origin endpoint for explicit actions and are excluded from configuration and exports. The host and provider process the selected input. Never paste secrets into labels, filenames or notes. Do not submit private content without permission. Disconnect and close the tab when done.
- The original shared trial permits 10 voice turns and 30 other actions through 31 December 2026 IST, including verification. Failed attempts may consume reservations. A camera check can make several calls. The remaining counts are global. Saved examples and local training remain available when the counters are exhausted.
- The private worker workspace credential belongs in KINETIC_KEY on your machine. Keep it separate from Sarvam credentials. Studio on Vercel does not store a team account or connect directly to your internal worker.

## Exports and replay

| Artifact | Contents |
| --- | --- |
| Export project | Versioned project.json with robot, channel mapping, source fingerprint, split, evidence index, decisions and fit settings. Reconnect originals to train. |
| Export with telemetry | A .kproject containing the configuration and normalized numeric dataset. Keep it private. The exact UTF-8 telemetry string is hashed with SHA-256. |
| Export with original files | Optional ZIP of the configuration and up to 64 MiB of currently connected original files. Choose **Open project file** and select the ZIP directly to restore local telemetry and evidence. Remote sources still need explicit reconnection. Training runs are separate downloads. |
| [Training comparison](https://kinetic-policy-studio.vercel.app/run) ZIP | Use **Open project file** to open the whole ZIP. Studio checks the telemetry and restored decision, then selects episode 20 or 50. Choose **Connect reference cameras** to inspect the recording or **Train & compare** to refit locally. The saved scores and the two policy archives stay in the ZIP. |
| Download both policies | Numeric checkpoints, predictor, metrics with sample states and actions, instructions, decisions, project, model card and file checksums. Checksums detect changes, not authorship. |

For local replay use Python 3.12 and NumPy. From the repository root, choose a new output path.

```sh
python -m pip install numpy==2.2.6
python -m studio.portable experiment.kproject replay.zip
python -m studio.verify_export replay.zip
```

The browser uses WebAssembly and NumPy 2.0.2. Native training may produce small numerical differences. The verification command replays both saved checkpoints with trusted local code. Never execute files from an untrusted ZIP.

### Replay with the Python SDK

Browser training works without Python. To use the SDK, [start the private worker](DEVELOPMENT.md) first. The client defaults to `http://127.0.0.1:4181`. For another worker, set `KINETIC_URL` to its HTTPS origin. Set `KINETIC_KEY` privately to reuse an existing workspace. Without a key, each invocation creates a separate workspace.

Download the Python wheel and [replay script](replay_project.py) from **Studio → Connections → Private worker**. In **Train & compare**, choose **Export with telemetry**. From the folder containing all three files, run the following commands with Python 3.10 or later.

```sh
python -m pip install kinetic_policy_client-1.1.0-py3-none-any.whl
python replay_project.py experiment.kproject worker.zip
```

The script submits the numeric data, settings and review text to your worker, then waits, predicts and downloads both policies. Use a new output filename for each run. Press Ctrl+C to cancel while waiting. Add `--delete` to remove the completed worker run after a verified download. Run `python replay_project.py --help` for usage, even before installing the SDK.

From the source checkout you can also install the SDK directly and run the example.

```sh
python -m pip install ./studio/sdk
python studio/replay_project.py experiment.kproject worker.zip --delete
```

```python
from kinetic_client import Client

client = Client()
print(client.capabilities())
run = client.submit_project("experiment.kproject")
print(run.id, run.status())
run.wait()
report = run.metrics()
print(run.predict(report["preview"]["states"][:8]))
run.download("worker.zip")
run.delete()
```

Use client.run(saved_id) to reconnect and run.cancel() to cancel a pending job. A portable run rejects unsupported fit fields, changed telemetry, duplicate decisions, validation edits and mismatched units. For a different experiment, change settings in Studio and export a fresh project.
