# Kinetic

**[Run a training comparison in one click](https://kinetic-policy-studio.vercel.app/run)** · [Watch the 90-second demo](https://kinetic-policy-studio.vercel.app/demo) · [See the evidence](https://kinetic-policy-studio.vercel.app/) · [Explore ALOHA results](https://kinetic-policy-studio.vercel.app/#aloha)

Open the first link in a modern browser. Kinetic loads a pinned UR5 recording set, checks a saved Sarvam review and trains locally with and without episode 20. The first run downloads a 14 MB Python worker plus the example data. No sign-in, microphone, API key, cloud compute or hardware needed. The two policy bundles, comparison and reusable project download together. This is a what-if analysis. The saved review stays unchanged.

**[Powered by Sarvam](https://kinetic-policy-studio.vercel.app/#sarvam)**. Select Clef to pause both cameras on a grip. Switch to 105B and check whether the earlier recording supports “return.” Mayura compares ten translated examples with the pick order in 43 training clips. Download the 15 matches, including the three with unresolved holds. Samvaad lets you compare two saved answers or open a live voice review. Exploring the saved examples uses no credits.

**302 episodes across six public datasets.** The original 153 episodes support the vision and label study. The [independent ALOHA study](studio/reference/ALOHA.md) adds 149 bimanual episodes. Removing the clips with the sharpest command changes increased offline prediction error in 39 of 45 paired runs. None of the studies measures physical task success.

**Which demonstrations should a robot learn from?** A robot picks up a red cylinder. Did it pick it up for the first time, or did it recover a displaced object? The answer can depend on what happened in the previous recording. Kinetic connects the cameras and action logs, checks each proposed instruction against the evidence and measures the effect of excluding a demonstration.

**[Open Kinetic Studio](https://kinetic-policy-studio.vercel.app/studio)** · [Try the UR5 voice review](https://kinetic-policy-studio.vercel.app/studio?example=14) · [Project guide](studio/PROJECTS.md) · [Studio release results](docs/studio-release.md) · [Ten-seed UR5 results](studio/reference/PAIRED.md)

[Train in your browser](https://kinetic-policy-studio.vercel.app/train) · [Watch the 60-second live Sarvam run](https://drive.google.com/file/d/1UQ4Q87GlfszfkUh2olfrhBmThhJAG0Ep/view) · [Review episode 14](https://kinetic-policy-studio.vercel.app/?station&set=ur5&episode=14&labels) · [Python client](studio/sdk/README.md)

**[Explore 80 paired comparisons](https://kinetic-policy-studio.vercel.app/?hold=50#benchmarks)** · [Data, method and Python replay](studio/reference/HOLDS.md)

On one UR5 validation split, restoring episode 50 reduced prediction error in 10 of 10 runs. Restoring episode 36 helped in 2 of 10. Keeping the full dataset beat all eight single-episode restorations across every seed. A reason to question a label can still leave a useful movement.

## Use the hosted product

[Studio](https://kinetic-policy-studio.vercel.app/studio) connects your robot profile, telemetry, camera clips, procedure evidence, human decisions and policy runs in one browser workspace. Start with real UR5 or SO-101 recordings or import a new dataset. A limited shared Sarvam trial runs through December 31, 2026 IST while slots remain. Use personal credentials in Connections for additional requests. Local training works without a login or provider key.

[Export a project and rerun it in Python](studio/PROJECTS.md) · [SDK example](studio/replay_project.py) · [Custom CSV](studio/templates/assembly.csv)

[Try a spoken correction](https://kinetic-policy-studio.vercel.app/review#spoken) with Dictate, challenge the word “return” with Voice Agents and [watch the Hindi review](https://kinetic-policy-studio.vercel.app/review#studio) from Content Studio. [Compare two policy refits with Cowork](https://kinetic-policy-studio.vercel.app/cloud#cowork). Excluding one training episode helped the UR5 fit and hurt the SO-101 fit. [See the evidence and live setup](docs/review-tools.md).

- [Correct a label](https://kinetic-policy-studio.vercel.app/review) against the procedure and camera evidence. Compare saved translations in ten Indian languages or connect your own Sarvam account for new documents, translations and live wrist checks.
- [Fit policies on your data](https://kinetic-policy-studio.vercel.app/cloud) with a public Hugging Face dataset or a LeRobot telemetry ZIP. Inspect the training episodes, add corrections, exclude selected takes and refit against the same validation split.
- [Train on this device](https://kinetic-policy-studio.vercel.app/train) with CSV or JSONL. The browser trainer needs no API key.

[Check the two hosted experiments](docs/hosted-results.md) · [Hosted setup and privacy](docs/vercel.md) · [Cloud limits](docs/cloud.md) · [Document AI](docs/operator-document.md) · [Mayura](docs/operator-language.md)

## Reproduce the experiment

1. Open [Policy Studio](https://kinetic-policy-studio.vercel.app/train) in a current desktop browser. Switch between **14 · Recovery** and **20 · Flagged**. Both proposed instructions use “return”. Only the first has evidence of a previous pick.
2. Select **Train on 53 real UR5 episodes**. The browser fits two behavior cloning policies for 20 epochs. Compare the traces on an unseen recording and download both checkpoints, the prediction script, model card and metrics.
3. Clear **Exclude 8 flagged training episodes** and train again to isolate the effect of trimming repeated actions. For your own data, drop a CSV or JSONL file below the example.

The browser trainer runs Python and NumPy on your device using saved Sarvam decisions. No login or paid inference is needed. The [single-host service](studio/README.md) adds larger camera archives, persistent workspaces, background jobs and a Python client. The [video](https://drive.google.com/file/d/1UQ4Q87GlfszfkUh2olfrhBmThhJAG0Ep/view) shows that service with live inference.

## What happened on real robot data

The [EvntCN UR5 dataset](https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj) contains 20,613 frames in 53 episodes. Kinetic kept related segments together across 34 source recordings. All three fits used the same 10 validation episodes, including three flagged ones.

| Training selection | Training frames | Normalized action MAE ↓ |
| --- | ---: | ---: |
| All 43 training episodes | 16,570 | 0.10097 |
| Trim repeated commands | 16,436 | 0.10215 |
| Trim repeats and hold eight flagged episodes | 14,181 | 0.10362 |

**The unfiltered policy performed best on this split.** Combining both filters raised action error by 2.62% on the same 4,043 validation frames. A questionable instruction can still accompany useful motion. Reviewers can keep the motion, revisit the label and test the decision. These are offline action errors. No physical rollout was measured. Browser and native NumPy results may differ slightly.

In a separate test of the browser reviewer, restoring the corrected label and motion for episode 20 changed the curated set from 35 to 36 episodes and the error from 0.10364 to 0.10204. Both fits kept the same 4,043 validation frames. The unfiltered fit still led at 0.10100. Reproduce this with **Save and include** in Operator review, followed by **Train with my review**.

### How Sarvam influences training

The live run made 149 successful requests through Sarvam Token Factory. Clef inspected 78 wrist crops and 34 scene pairs. Sarvam 105B proposed task instructions, 105B Conversations repaired malformed proposals, Prism checked pick order and destination, and EmbeddingGemma 2 matched related descriptions. Repeated inputs shared responses within the run. Kinetic's rules also check earlier picks and displacement before accepting a recovery label.

The review produced 42 supported labels, including 8 recoveries, and 11 flags. Flagged training episodes can be excluded from the curated fit. Neither policy takes language or video as a runtime input. [Inspect the decisions](studio/reference/decisions.json) · [Reproduce the scores](studio/reference/README.md) · [Read the camera checks](docs/mining.md)

## Run locally

Use Node 22.13+, npm, Python 3.12, uv and FFmpeg. The first build downloads the browser runtime.

```sh
npm ci
sh studio/release.sh
uv run --python 3.12 --with-requirements studio/requirements.txt python -m studio.launch
```

Open [the local trainer](http://127.0.0.1:4181/train). The default configuration uses saved examples. For fresh calls, read [Managed Sarvam](studio/README.md#managed-sarvam) and configure credentials on the server only. See [Development](studio/DEVELOPMENT.md) for tests and builds.

## Reviewer guide

The links below target a local review station. For the hosted edition, start at [Kinetic](https://kinetic-policy-studio.vercel.app/) and choose **Correct a label**.

**[Public web deployment](deploy/README.md)** · To build the guest edition, run `npm run package:web`, then `npm run test:web` with Chrome and FFmpeg installed. Preview it with `npm run preview:web`. Deploy the extracted contents of `.runtime/Kinetic-web.zip` at the root of an HTTPS domain. The public service runs without a key. Leave the private station on loopback. Visitors can inspect three sets of saved Sarvam labels or open their own logs and prepared folders locally. The guest build also offers a [standalone Sarvam labeler](scripts/semantic/labeler-guide.md) for compatible recordings. Visitors can inspect crops offline and generate proposals from their desktops with their own account.

**[Explore Kinetic](http://127.0.0.1:4173/)**. The homepage plays three physical SO-101 transfers when the Method section is visible. Scrub, pause or jump to the frame where a stationary interval ends. Reduced motion starts paused.

**[Try product](http://127.0.0.1:4173/?station&set=ur5&episode=16&labels)** opens a proposed recovery on a real UR5 wrist frame. Select **Compare the cut** to compare the preceding recording with this segment. Confirm the label after checking the footage, then choose **Prepare split**. Each confirmation is attached to the exact run and instruction. Export review JSON to resume later. [Read the Sarvam pipeline and benchmark](docs/mining.md).

**[Prepare your first split](docs/mining.md#prepare-your-first-split).** In a fresh UR5 review choose **Prepare split**. The default preview counts 32 training episodes, eight validation episodes and 13 omissions. Inspect any omission or choose **Review episode 16** to open the return at wrist frame 155. **Compare draft grips** includes pending proposals for comparison. It leaves every decision unchanged.

**[Focus on a review queue](docs/field.md#focus-on-a-review-queue).** Open the [UR5 ready queue](http://127.0.0.1:4173/?station&set=ur5&episode=14&labels&queue=ready) and choose **Focus**. Move between the proposed grip frames with Shift + ← or Shift + →. The recorded task, camera and signals stay available as you work through the queue.

**[Watch both cameras](docs/field.md#pair-camera-views).** Open [UR5 episode 16](http://127.0.0.1:4173/?station&set=ur5&episode=16&labels&pair&frame=155&camera=wrist) and play the grip. Pause on a sample, select a view for a flag, or copy a link to the reference frame. The same controls work with a prepared two-camera folder. Private files stay in the browser and have no frame links.

**[Review repeated wrist images](docs/field.md#review-repeated-wrist-images).** [Open the 29 D1V1 cases](http://127.0.0.1:4173/?station&set=d1v1&episode=1&labels&queue=repeats) and select **Wrist image repeats at F144**. See which commands and measurements changed during the identical images, open the largest step for a joint or verify the report against the recording.

**[Compare a wrist image to the gripper trace](docs/field.md#grip-timing).** In episode 16, open **Grip timing** above the trace. Inspect the close command at F137, the crop used by Clef at F155 and the measured 90% crossing at F170. Scrub a third view, open a frame for review or verify the timing report for all 78 UR5 intervals.

**[Plan reviews for a split](docs/mining.md#plan-reviews-for-a-split).** In **Prepare split → Plan reviews**, choose a motion forecast or a UR5 grip study. See which independent recordings are missing, open a proposed label at its wrist frame and return to the plan after deciding. Each review updates the counts without moving recordings between partitions.

**[Fit a forecast on your own split](docs/mining.md#score-your-current-split-in-the-browser).** Select **Prepare split → Forecast** to fit a motion model on this device, compare it with repeating the last command, and inspect the largest miss on the recorded camera and trace. The exported Python reader can refit the model and verify the browser report.

**[Check for overlapping projects](docs/mining.md#compare-projects-before-combining-splits).** Before combining exports, use **Prepare split → Check project overlap**. Spot a training recording reused in validation, inspect its camera and motion evidence, then save a separate project that sets the matching recording groups aside. The recorded UR5 pair reproduces 745 rows that change sides between two independent drafts.

**[Check a past export](docs/mining.md#check-a-previous-split).** After [combining two reviews](docs/field.md#compare-two-reviews), open **Prepare split → Check ZIP**. Reproduce the old file locally and see which rows are affected by a changed decision. Trace a held recovery back to the disputed camera frame.

**[Compare grip paths](docs/mining.md#compare-grip-paths).** Which training example resembles a held-out return? In the UR5 draft, 8 of 13 closest paths have a different task. For episode 16, the closest path places a red cylinder. The closest blue return comes from a second grip in that same training recording. Compare the actual wrist images, scrub the measured paths together and find pending examples for uncovered tasks.

**[Test a stricter wrist score](docs/mining.md#test-a-stricter-wrist-score).** In **Prepare split → Forecast**, see which training episodes would disappear if you required stronger Sarvam Clef colour evidence. Jump to the weakest frame, including an earlier grip supporting a return. Refit on your recordings, keep validation fixed and verify both models with NumPy. In the recorded UR5 draft, a 0.95 minimum removes 2,106 training rows and increases mean error at +8 frames by 0.624%.

**[Inspect an unsupported return](http://127.0.0.1:4173/?station&set=ur5&episode=43&labels&queue=returns)**. In episode 43 Prism accepted red as the current target. The earlier wrist frame shows a blue cube. Kinetic retained the evidence and blocked the proposed return. **[Test the training export](http://127.0.0.1:4173/#forecast)** to trace a held-out prediction error back to the exact robot frames.

**[Motion audit](http://127.0.0.1:4173/?station)** opens all 53 UR5 episodes. Step from frame 20 to 21, switch to Wrist or use the dataset title to switch between the two SO-101 collections. See [dataset credits, measurement assumptions, offline import and export formats](docs/field.md).

**Run the audits** with `npm run audit:field`. The full source includes 103 episodes with two camera views and 50 more episodes with a wrist view. Dataset inputs from EvntCN, Z0217 and Luc Salommez are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Kinetic extracts numeric CSVs and silent viewing copies, calculates findings and writes drafts to `.runtime/robotics`. The optional Sarvam speech workflow is separate.

**[Inspect a raw snapshot](docs/field.md#prepare-a-local-lerobot-snapshot).** Choose **Open my data → Open LeRobot folder**. Preview the cameras and choose views. For larger folders, [choose a batch of whole recordings](docs/field.md#choose-complete-recordings) and find an episode by ID. Both sides of a tagged recovery stay together. For a private collection in the full macOS or Linux station, select **Prepare on this computer**. Once Kinetic verifies the clips, choose **Download prepared ZIP** to keep a copy and **Open in review** to save a project. This runs locally with Python, NumPy, PyArrow, FFmpeg and ffprobe. The website and portable reviewer offer the command line. The offline converter reads the local Parquet data, checks timing and missing footage, and prepares the recordings for review. Start with `python3 scripts/robotics/field.py ./snapshot --inspect`. For an unpublished collection run `python3 scripts/robotics/field.py ./snapshot ./prepared --local`. Open **Local source** in the reviewer for a receipt and [verification steps](docs/field.md#private-recording). No keys are needed.

**[Label your own recordings](http://127.0.0.1:4173/?station=import).** Choose **Open LeRobot folder** or **Open a real UR5 pair**. Under **Inspect evidence**, check grip crops and compare both sides of each cut. Load matching predictions, attach a label file or run a job on the [private station](docs/mining.md#private-station-jobs). New Sarvam calls require a configured account and separate approvals to share evidence and spend credits. The public website does its file processing inside the browser.

**[Audit camera history](docs/mining.md#audit-camera-history)** in [D1V1](http://127.0.0.1:4173/?station&set=d1v1&episode=1&labels). Choose **Prepare split**, include unreviewed episodes as a draft and open **Camera history**. Compare two, four or eight observations, inspect the longest repeat and verify the report against the exported arrays.

**[Read camera batches](docs/mining.md#camera-observations)**. In a semantic split, use **Camera inputs** to inspect the shape and include the verified episode clips. The bundled Python reader joins each camera history to robot states, action targets and padding masks. You can also point it to your prepared folder or reviewer ZIP.

**[Review a return at the exact grip](http://127.0.0.1:4173/?station&set=ur5&episode=14&labels&queue=ready)**. Choose **Queue** above the episode list and select **Ready**. Search for `#14` to see the wrist image and gripper readings at F234. Open that episode to inspect the full recording. A confirmed label leaves the Ready queue. [How the review queues work](docs/field.md#review-queue).

**Pick up a review later.** Choose **Save project** on a real dataset and give it a name. After the first save, notes, decisions and episode position save automatically. Wait for **Saved** before leaving. **Projects** lists local reviews, with direct links to outstanding work, including withheld proposals and recoveries waiting on disputed evidence. Use **Back up** on a project to [move it to another browser](docs/field.md#back-up-and-restore-a-project). The ZIP keeps imported recordings, labels and decisions together. Reference projects require the matching installed dataset.

The project lives in IndexedDB on this browser profile and origin. A reference set uses the installed recordings. A log or prepared folder needs space for a verified local copy of the input (256 MiB maximum per project). Clearing site data or browser eviction may remove it. Anyone using the same browser profile can access it. If another tab has changed the project, save a separate copy. These projects are separate from the authenticated team workspace for captured takes.

**Import your own data.** Drop a single camera clip or a robot action log onto Overview. Kinetic previews a video before recording and checks JSONL or CSV logs in memory.

**[Audit a synthetic trajectory](http://127.0.0.1:4173/?station=trajectories&example=1)**. Locate three missing frames, inspect the controller commands and export the findings. Open **File format and limits** to download the synthetic JSONL example. See [supported fields, limits and checks](docs/trajectory-audit.md).

**Try a simulated sample review** on the [running full station](http://127.0.0.1:4173/?sample) or the [portable reviewer](http://127.0.0.1:4174/?sample). Three transfers put red in blue. Which one would you keep? Inspect the motion beside the ending, claim a take, then approve or exclude it. The temporary review needs no login, credits or device access.

In **Replay → Hidden detour**, select a saved Sarvam word to inspect its timing and choose **Compare ending** to examine the motion. **Exit and return** shows a different failure where both the initial placement and the ending look right. The speech example and synthetic scenes have independent clocks.

**Is it a bad demonstration or the wrong instruction?** Choose **Replay → Wrong bin → Save to review → Compare all four tasks**. The same motion fits red to gold even though the request was red to blue. In **Hidden detour** no single transfer explains the motion. Kinetic leaves both takes on hold. A reviewer can investigate the mismatch without rewriting the operator’s intent. See [how Kinetic tests the instructions](docs/instructions.md).

**Did the team fix the failure?** In a signed-in project, open a held take and choose **Record replacement**. After a new capture, select **Prepare for project review**. Confirm permission and submit. **Linked attempts → Compare attempts** puts an incident frame beside the replacement. Reviewers decide each take independently. The queue counts each original with an approved replacement once, even when the operator needed several tries. [Follow a retry through review](docs/workspace.md#collect-and-compare-a-replacement)

## Open the station

For a credential-free walkthrough, the [offline reviewer guide](docs/reviewer.md) accompanies the separate Kinetic-review ZIP. For live instruction capture use the full station below.

Use Node 22.13 or newer and npm. Tested on Node 26.7 with a Chromium-based browser. From this folder run

```sh
npm ci
npm run build
npm start
```

Open [the local station](http://127.0.0.1:4173). Keep the same host and port between sessions to retain access to browser storage. Server binds to loopback only. For a one-command build and start after install, use `npm run dev`.

On macOS, **Start Kinetic.command** opens the running station or builds and starts it. A first installation can need network access to download npm dependencies. After installation, `npm run doctor` builds, checks the distribution for private paths and the configured key, checks the local port and reports optional Python availability. When a station is already running it compares every served file with the build. The check does not activate a device, validate a provider account or consume credits.

- **Offline path.** Replay works without a key. Under Capture choose Local rules and use a short command such as “Move the red block into the blue bin.” Single-station capture and the personal review queue run in the browser. A team submission copies the selected take to the local workspace server for a second pixel check.
- **Speech path.** Put a Sarvam API key in a private `.env` next to `package.json` using `.env.example` as a guide, or set the process environment. Restart the server. Never put the key into browser code, screenshots or exports. The header shows configuration, not account validity.
- **Data.** With Sarvam selected, instruction text and optional microphone audio go through the local gateway to Sarvam. Bulbul receives short corrective phrases. Interactive capture and station review keep video local. The separate, opt-in mining CLI sends selected image crops and task descriptions to Sarvam. See [privacy and paid reruns](docs/mining.md). Evidence files can contain private images, notes and transcripts. Use consented footage, download needed records and delete local takes after use.

## Team review and dataset release

Open **Workspace** on the full station. The first local user creates the owner account. Set it up on a trusted computer. Create a project and choose **Load three examples**. All three demonstrations end correctly. The server independently measures the images and holds two. Choose **Inspect hidden risk**, compare the incident and ending, claim a review and record the reason for exclusion. The examples stay out of releases.

**Bring a batch to the team.** After processing a video batch in Capture, choose **Review this batch → Prepare team review**. Check the destination project and select the recordings you have permission to share. Each take is checked and saved individually. A lost connection can interrupt a response after a successful write. Confirm the remaining selection to continue. The server recognizes identical captures and keeps any existing team decision. [Batch transfer and recovery](docs/workspace.md#share-a-batch-and-resume-a-transfer)

For a collection run, use **Submit local take** to add a consented recording. The owner can invite operators and reviewers. Once the reviewers have made their decisions, the owner selects **Releases → Freeze release**. Each snapshot fixes the approved recording IDs, task labels, timing and evidence hashes. Later decisions can enter a new snapshot. Freezing keeps everything local.

**Hand the decision to a data engineer.** Choose **Release ZIP** to prepare the reviewed evidence, pixel reports and manifest together. Open **Verify ZIP offline** for the command that checks this exact download. On a matching installation, it verifies both digests and remeasures every stored JPEG. A changed frame can fail the replay even if the saved motion trace still looks correct. All downloads are unencrypted. The 128 MiB ZIP limit has a per-file fallback.

Use the [workspace guide](docs/workspace.md), [account model](docs/identity.md), [server pixel check](docs/recheck.md) and [offline release verifier](docs/team-release.md). For station recovery, the [backup procedure](docs/team-backup.md) snapshots committed SQLite data while work continues. A restore uses a fresh directory and clears old sessions and invitations. The backup includes private accounts and team records, so keep it separate from a training release.

## Three-minute walkthrough

1. In **Replay**, inspect Hidden detour. Seek to six seconds. Red ends in blue, but green moved first. Jump back to the incident. Use the word buttons for a saved Saaras speech trace. The synthetic video and recorded speech trace have separate time origins.
2. In **Capture**, load the compressed Hidden detour test clip. Check the default command and press Confirm & start. The video is sampled by the same capture path as a local file. Open Review recording. Inspect the timeline and the independent pixel audit.
3. Choose Start linked retry and select the Clean transfer clip. Confirm again. Check the parent link. An eligible take still needs a reviewer. Test clips stay out of the accepted index even if approved.
4. Choose **Camera bump** in Capture with the red-to-blue command. Motion alone should pass. In Review, select **Mat alignment → Peak** and drag the comparison divider across the bin edges. A sustained 12 px shift should block approval. This synthetic clip simulates a camera shift.
5. Try a live correction such as “हरा नहीं, लाल ब्लॉक सुनहरे डिब्बे में रखो।” Check the resulting task, listen to a cue, and try an ambiguous instruction. Wait for Listening and finish before 11 seconds. A timed-out instruction is discarded. Do not move until the task is confirmed.
6. Go to **Validation → After placement → Replay exit and return**. The block settles, leaves the bin and returns. Both the first decision and the final image look correct. Choose **Loop change** to see why the audit holds the clip.

### Inspect an event

Use the frame buttons to step through measured samples. Focus either player slider for keyboard control. Left and right move one recorded frame. Home and End jump to the first and last frames. Space plays or pauses. O and D seek to the original onset and decision. L repeats the flagged interval at half speed. In the visual audit, **Show in player** opens the exact selected frame. Keyboard commands cannot approve or exclude takes.

## Physical setup

Print [the A4 station mat](public/station.svg) in landscape at actual size. Use matte red and green pieces roughly 20–26 mm wide. Fix a 16:9 camera above the station with diffuse lighting. Keep the full mat within the center crop. In Capture, choose the camera or a consented local video, calibrate the four mat corners clockwise from top left and confirm the rectified preview. Changing sources clears calibration.

Begin with both blocks on the crosses. Hold still for one second. Move only the chosen object. Keep both blocks visible and still until capture stops. A thin pusher or a side grip minimizes occlusion. The app observes 2D displacement in fixed geometric zones. It cannot detect grasp success or infer arbitrary bins. A significant gap or ambiguous movement triggers review.

After the first 500 ms stable placement, single capture aims to observe another 750 ms within the 12-second limit. Ending the take or reaching the end of the file can shorten this check. Other terminal decisions stop capture immediately. For full-file coverage, choose **Batch videos**. No method here can judge events after recording stops.

## Inspect a spoken instruction

Under Capture, the microphone meter shows input level and elapsed time. Finish speaking to drain the last partial packet. The browser checks the worklet and gateway sample counts before using the transcript. Expand **Speech timing** to inspect levels, timing and the relevant spoken colors. Selecting a word in Review highlights its intervals. Signal measurements are independent of the video clock. The local archive excludes raw audio. See [speech capture and transport tests](docs/speech.md).

## Triage several clips

In **Capture → Batch videos**, select up to 24 local videos of the same transfer or choose **Try three synthetic clips**. Confirm one task with local rules or Sarvam. Choose red to blue for the demo. The station samples video presentation timestamps and remeasures the saved JPEGs before filing each complete clip for human review. A camera shift and a wrong first movement should hold two of the three demo clips.

Download the triage report before leaving, then open **Review this batch**. The report separates operator uploads and simulations and records duplicates, failures and cancellations. Each saved take carries its source digest and position in the batch. Use a fixed aligned view and clips up to 12 seconds each. See [browser batch review](docs/video.md#browser-batch-review) for limits, repeatability and privacy.

## Hand off a reviewed collection

Choose **Review → Check & prepare** for the whole station or one batch. Download a printable report and a QA JSON snapshot. The station validates the saved evidence, separates simulations and highlights missing batch positions. Load an earlier report to compare later decisions. Expand **Package evidence files** to download an unencrypted ZIP of accepted recordings or the complete review set. The archive contains the matching receipt and sensitive evidence. After extracting it, a recipient can choose **Review → Verify a received delivery** without importing anything. The equivalent local command is `npm run verify:qa -- report.qa.json evidence-folder`. See [review reports](docs/qa.md) for the accepted-only check and privacy limits.

## Engineering

- `src/engine.ts` segments colored pixels, extracts connected components and estimates normalized footprints. A deterministic temporal rule checks visibility, displacement relative to the initial footprint, dwell and bin overlap. Policy constants, the decision frame and the onset are explicit.
- `src/calibration.ts` maps a quadrilateral into station coordinates using a validated planar homography. Calibrated frames are the archived evidence. A 3D trajectory cannot be inferred from that transform.
- `src/archive.ts` stores sampled JPEGs, media times in milliseconds, task provenance, decisions, notes and retry IDs in IndexedDB. An export is a versioned JSON evidence bundle with a SHA-256 checksum. Import validates and replays it, then resets review. Checksums detect corruption. They provide no sender authentication.
- `src/forensics.ts` measures saved images again. The audit can disagree with the stored trace or request manual inspection. Full disagreement blocks approval. An inspection warning needs a note. Only approved camera or file takes enter the accepted index. That index references evidence, not robot actions.
- `server/sarvam.ts` implements [Saaras v4](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/realtime-streaming) final word timing, [105B Conversations](https://docs.sarvam.ai/api/token-factory/chat-completions) structured task extraction with evidence checks, [Mayura](https://docs.sarvam.ai/api/api-guides-tutorials/models/mayura) review gloss and [Bulbul v4 Flash](https://docs.sarvam.ai/api-reference/text-to-speech/convert) spoken correction. Translations do not change task IDs. Unknown terms require operator clarification. The local fallback is a restricted color-slot parser.
- Gateway limits include same-origin POST and WebSocket checks, input sizes, a rate limit, finite audio duration and an estimated eight-unit reservation ceiling persisted in `.runtime/usage.json`. Reservations include failed calls. They are a local safeguard, not an account balance. Review [actual billing](https://docs.sarvam.ai/api/getting-started/pricing) in Indus. This service is for one trusted workstation. Do not expose its port publicly.

## Reproduction

```sh
npm run check
npm run bench
npm run bench:registration
npm run bench:continuity
npm run bench:pairing -- --check
npm run build
```

`npm run bench` renders 192 deterministic trials from six scene types, four object/zone pairings and eight imaging or timing conditions, then runs the same detector and reducer. The generator provides pixels, never target coordinates, to the detector. Raw outcomes live in [public/bench.json](public/bench.json). Rebuild to serve changed results. Optional `npm run clips` regenerates the three sample MP4 files with FFmpeg and libx264. Tests and benchmark generation require no credentials or physical devices.

The current controlled run had 192 exact verdicts, including 0 false approvals among 128 non-ready cases. The requested-object final-frame rule passed 96 of those 128. The simulation and detector share geometry and the shapes are simple. These counts say nothing about error rates on a real collection floor. Physical validation is pending.

The separate [alignment benchmark](public/registration.json) uses 52 controlled JPEG sequences rendered from the printable mat. Color tracking alone marked all 12 sustained-shift trials ready. The independent grayscale check held all 12 and held none of 20 stable controls. Four one-frame jumps required inspection and 16 ambiguous scenes produced no reliable alignment decision. See [registration method and limits](docs/forensics.md#background-registration) before interpreting the numbers.

The [post-placement benchmark](src/continuity-bench.json) covers 32 synthetic JPEG sequences. All 20 adverse sequences passed the initial motion rule, including eight that also passed the final-frame check. The audit held all 20. Eight stable sequences passed and four brief visibility losses required inspection. See [placement checks](docs/forensics.md#after-placement) for the thresholds, evidence limits and repeatable example.

## Deployment boundary

### Prepare an offline walkthrough

Run `npm run package:review` to build `.runtime/Kinetic-review.zip`. The package contains the compiled interface, synthetic clips, validation results, local gateway, Python alignment script, license notices and a file checksum manifest. The offline server omits the Sarvam client and speech relay at build time and ignores API keys. It binds to 127.0.0.1 on port 4174 so its browser queue is separate. The ZIP needs Node.js 22.13+ and no npm install. See [offline reviewer instructions](docs/reviewer.md).

With port 4174 free and Python 3.10+ available as `python3`, run `npm run test:review`. The checks extract the ZIP into temporary folders, detect a damaged file, start an isolated server, compare all served assets, request MP4 byte ranges, check port reuse and verify a synthetic recorder alignment including a missing-row rejection. They never open a browser, request device access or contact a model.

### Limits

This is a loopback-only pilot for one trusted station. Personal takes use browser storage. Team accounts, project evidence, decisions and local releases use SQLite in `.runtime/team/` on the same machine. Workspace roles govern the team database. They do not isolate personal browser history on a shared browser profile. Use separate operating-system profiles where appropriate. A workspace submission creates a persistent copy. The current pilot has no automatic retention policy, off-site backup, remote tenancy or signed attestations. Reviewers can check the evidence against the station policy. They cannot certify physics, robot safety or suitability for training from this alone.

## Recorder integration

The [alignment CLI](docs/robotics.md) reads a Kinetic export and a separate recorder clock. It fits a clock map from paired anchors, checks evidence integrity, and writes a QA sidecar with the original episode and frame identifiers. The source recording is left untouched. Use explicit consent for a real recording. Use the synthetic flag for the included example. Neither the browser nor the joiner generates robot control actions.

See [station calibration](docs/calibration.md) for angle limits and [independent verification](docs/forensics.md) for image remeasurement and stress tests. A successful take keeps a short extra tail for sampling checks. Motion decisions stay latched at the first decisive frame.

### Practical checks

- **Recorder** runs the alignment engine in the local UI. Try the supplied example, then turn on the missing-frame switch. The intact clock join should pair 61 samples and highlight frames 112–120. A gap should produce no mapping. Your own CSV must contain only the ordered numeric columns shown in the UI, at most 2 MB. Use clock observations measured independently of the desired result. Local temporary copies are removed on completion. Python 3.10+ is required for this feature and the integration tests.
- **Review** separates built-in simulations from camera and file takes. The insights panel shows repeat failures, recovery of a rejected task, and missing-object windows. Uploads are operator supplied. Kinetic cannot establish that an arbitrary uploaded video depicts a physical scene.
- **Capture** sends proposed 105B language tasks to [Sarvam Prism](https://docs.sarvam.ai/api-reference/decisions/systemone) for a separate text check. Explicit disagreement asks for a rephrase. Service failures are visible. Scores are diagnostic and never determine motion. The stored text run matched 11 of 12 prompts, versus 10 of 12 for the restricted parser. Both models accepted the first clause of one two-transfer command. A new deterministic scope check blocks that construction, with regression tests. Inspect [the original run](public/language.json). To rerun with your own credits use `npm run bench:language -- --use-credits`, which updates the local report. Keep the earlier run for comparison.
- **Batch video** runs with FFmpeg 6+ and ffprobe. Try `npm run audit:video -- scripts/video/example.json --strict` and `npm run test:video`. See [the manifest and scoring guide](docs/video.md). This path stays offline.
- **Integration tests** run with `npm run test:robotics`. The full snapshot and alignment tests use PyArrow, NumPy, FFmpeg and ffprobe as documented in the [recorder guide](docs/robotics.md#reproduce-tests). Run `npm run verify-release` after building to check tracked files and compiled assets for private paths and the configured token.
- **Browser tests** run with `npm run test:browser` and an installed Chrome. Set `KINETIC_CHROME` to a Chromium executable to use a different installation. The tests build both editions and start disposable stations and fresh headless profiles with capture disabled. They exercise the three sample decisions, refresh, reset and exit on both editions. A separate test approves generated evidence, freezes a release, downloads it at a 390 px viewport, replays the saved frames using both verification paths and compares the individual downloads. The real account and recordings stay untouched.

## Preflight and troubleshooting

Capture checks the same center-cropped or rectified pixels used for recording. Place both pieces on the printed start marks and hold still. A live camera must show one candidate of each color with more than 75% of its measured box in its start area and at least 400 ms of stability. A shift larger than 0.16 block widths or heights resets the check. A stalled media clock locks the start button. After starting, keep the pieces still until the recording confirms tracking independently. The preflight sample is never substituted for recorded evidence.

For a file, the check covers the opening frame only. A file with a bad start can still be inspected. The motion engine decides whether it saw enough evidence. Luma is the estimated average brightness on a 0–255 scale. Bright or dark surfaces trigger hints only. One stable image cannot distinguish a paused physical scene from a frozen picture with an advancing clock. Reviewer remeasurement checks duplicate frames separately.

Each built-in clip can be downloaded under Capture for offline use. Loading an identical copy through Choose video keeps it labeled as a simulation even when renamed. This byte comparison covers only the bundled clips. Edited copies, re-encoded simulations and other uploads require operator verification.

## Local archive and queue memory

The review list and analytics read a metadata store containing timestamps, task data, measurements, decisions and notes. The full JPEG evidence loads on demand for the selected take, recorder alignment or verification of an accepted export. The accepted index is assembled from individually validated records in one database snapshot. A missing or invalid accepted record stops the entire export. Queue memory still scales with the number of measurements. It no longer includes the media for every recording.

Opening a version-one browser archive upgrades it atomically. A cursor builds metadata one record at a time without rewriting the original evidence. If the upgrade is blocked, close other station tabs and refresh. In Review, “encoded frames” is the size of stored data URL text, not the physical disk usage. The site storage estimate depends on the browser and includes other data for this origin.

A review can replace only a pending decision with identical evidence. Stale decisions, duplicate imports and cyclic retry links are rejected. Use Refresh queue after simultaneous edits. Deleting a parent removes its frames, leaves the child in the queue, and marks the link as unavailable. Always export wanted evidence before deleting local data.

Run `node_modules/.bin/tsx --test tests/storage.test.ts` to reproduce the transaction checks with an in-memory IndexedDB implementation. They include the archive upgrade, rollback, concurrent writers, delayed imports, bad evidence and a size comparison on artificial frame strings. This is a data-layer test, not a browser heap measurement.

## Recovering interrupted recordings

After **Confirm & start**, Capture writes the first JPEG and its measurement locally, then saves groups of five. Previews and calibration screens do not start a recording. Hiding the tab, leaving Capture, a change in frame dimensions, a read error or a feed stall can interrupt a recording. A deliberate **End take** still finishes the ordinary capture and evaluates the evidence collected so far.

Open **Review → Interrupted recordings**. Choose **Inspect**, scrub to a frame and download the partial JSON if needed. **Discard** permanently removes that draft after confirmation. To rehearse, start the synthetic clean transfer and go to Review before placement. The panel refreshes every five seconds. After an abrupt shutdown, reopen the same browser profile and station address and wait up to 35 seconds from the last write. The delay protects recent writes in other tabs. Interrupted recordings remain local until discarded or site storage is cleared.

The separate `kinetic.interrupted.v1` file contains aligned frames and samples, clock, source, command, optional calibration and retry parent. It has no approval or verdict. It cannot enter the take importer, queue metrics, accepted index or recorder workflow. Collect a fresh take for review. Browser eviction, full storage or an abrupt shutdown can lose recent frames or the entire draft. The journal is best effort and shares the local storage quota with finished takes.

Archive version three adds temporary metadata and frames to existing archives. A normal finish writes the take and queue entry and deletes its temporary data in one transaction. If that transaction fails, committed temporary frames remain recoverable. Keep the page open and use **Save recovery copy** for the complete in-memory take if available. Run `node_modules/.bin/tsx --test tests/recovery.test.ts` to exercise rollback, missing frames, concurrent readers and upgrades using in-memory IndexedDB.
