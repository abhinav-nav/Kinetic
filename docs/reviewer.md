# Kinetic · Offline review station

Kinetic connects physical robot recordings to action and state traces. The separate Sample review, Replay and Validation tools use controlled simulations.

## Start here

1. Extract the complete ZIP. Keep the files together. Use Node.js 22.13 or newer and a current Chromium browser. The optional Recorder example also needs Python 3.10 or newer available as `python3`.
2. On macOS, open **Start Kinetic Review.command**. On any system you can instead open a terminal in the extracted folder and run `node launch.mjs`.
3. Open [the local reviewer](http://127.0.0.1:4174/). Keep the terminal open. Press Control-C in the terminal to stop.

There is no npm install, cloud account or device permission needed for this walkthrough. Run `node launch.mjs --check` to check Node, the local port, bundled file checksums and optional Python support. The checksums detect accidental edits and do not authenticate the publisher.

## Try the product

Select **Try product** to inspect [UR5 episode 16](http://127.0.0.1:4174/?station&set=ur5&episode=16&labels). Compare the cut, check the grip and the placement, and confirm or exclude the proposal. **Prepare split** uses confirmed labels by default in this view. The draft option also includes pending proposals that cleared the automated checks. Saved Sarvam inference is available offline. See [methods](docs/mining.md) and the included Python reader.

Before any decisions, **Prepare split** previews draft counts. Use **Review episode 16** to check the return or **Compare draft grips** to include pending proposals and compare measured paths. The comparison leaves labels pending. **Back to split** restores the settings. Clear **Include unreviewed episodes as a draft** to restrict the download to reviewed data. The omission list explains why each episode stays out and can open the exact flagged source of a blocked return.

**Compare wrist grips** inside the cut comparison opens a pair of recorded frames. In episode 16, select the earlier blue grip at episode 15 F337 to review that exact camera frame. If the earlier object, observed action or camera evidence is disputed, **Linked holds** shows the recovery that depends on it. A linked hold pauses a saved confirmation and keeps that label out of semantic splits until the earlier dispute is resolved. Reopening the split dialog always starts with drafts off.

Choose **Flag label** to pin a concern to the current camera frame. A saved flag blocks the episode from every split, including drafts. **Export flags** produces JSONL for a separate review. Use **Import** on the same dataset to preview any decisions that would be replaced. See [how to reopen a flag](docs/mining.md#flag-a-label-for-correction).

**Inspect one action at a time.** In UR5 episode 14 choose **Compare the cut**. The first wrist image supports a blue cube placement at F42–124. The second supports a possible return of the red cylinder at F216–311. The opening command falls outside each interval. Use **Compare wrist grips** to check the earlier red grip at episode 13 F112. The scene change and color match provide evidence for the proposal. Confirming an instruction does not certify physical success.

In **Prepare split**, expand **Grip targets** to compare proposed returns with other placements and motion outside those grips. A complete chunk stays inside the anchor grip for the full action horizon. Changing **Action steps** updates these counts. The full episode and its original actions are preserved. See [Training by grip](mining.md#training-by-grip) for how to use the masks.

When a UR5 split includes usable returns and placements, **Grip targets** shows the command for comparing five training selections. Check the cross-validation result and the full-motion error before deciding to filter your data. The [selection study](mining.md#compare-five-training-selections) explains why the two validation returns alone can mislead.

In **Prepare split**, expand **Task coverage** to inspect instructions unique to validation. Open **NumPy** to adjust the observation and action lengths or disable arrays. Extract a confirmed labelled split, install NumPy and run `python3 read_training.py . --arrays` in the extracted folder. Use the included masks to remove padded actions from the loss. For an explicitly requested draft, append `--allow-draft` to inspect unconfirmed data.

Open [Motion audit](http://127.0.0.1:4174/?station). Inspect the rotation change between frames 20 and 21. Toggle Wrist, open Prepare split and see how the source groups affect the holdout. Select the title to switch to the SO-101 cube transfers. Use **Export review** to save notes and decisions, and **Import** on the matching dataset to resume. See [dataset sources, credits, methods and limits](docs/field.md).

Choose **Open LeRobot folder** for a [prepared local recording](docs/field.md). A folder without labels shows a local compatibility check. Expand it to inspect the camera roles and gripper indices or find out why mining is unavailable. To generate labels, use the [source edition instructions](docs/mining.md#bring-a-compatible-recording).

Imported CSV and JSONL logs open in Signals. The optional three-axis model is illustrative. Use it only for matching joint offsets in radians. Overview keeps your work in memory as you switch station tools. For installed datasets, **Save review in this tab** can restore decisions and notes on reload. Uncheck it to clear that dataset’s tab copy. Imports stay in memory until you select **Save project**. A saved project includes copies of imported recordings and review data in this browser profile. Wait for **Saved** and open **Projects** to resume. Export a backup before moving devices or clearing site data.

For a semantic split with arrays, **Camera inputs** shows the RGB tensor shape. Copy the selected camera clips into the ZIP or point the Python reader to this reviewer's `dist/assets` folder for built-in recordings. [Check the camera batches](docs/mining.md#camera-observations).

## Check a disputed return

The **Return conflicts** filter lists five UR5 proposals that passed Prism’s check of the colors and destination. Open episode 43. **Compare the cut** explains why the proposed return is withheld. Select **Episode 42 · blue F169** to inspect the earlier grip. The later grip was red. Confirmation is disabled, and the draft export also omits the disputed label.

## Inspect a forecasting error

Under **Benchmarks**, follow **See training check**. Switch between one, eight and fifteen frames ahead. **Largest miss** on UR5 at fifteen frames opens episode 25. Jump from **Input F152** to **Target F167**, or replay the movement with context. The recorded Z command rose faster than the forecast. This tells you where to inspect the signals. It does not mean a reviewer should reject the example. **All forecasts** opens a separate tab to preserve your station.

For offline reproduction, extract the training drafts and run `python3 forecast.py . --allow-draft --check forecast.json` with NumPy installed. The combined drafts contain pending proposals. The test checks future commands and cannot measure the effect of labels or robot performance.

## Inspect a robot log

For synthetic practice, [open the example](http://127.0.0.1:4174/?station=trajectories&example=1). Episode 1 has a gap between frames 19 and 23. Select another action or state channel to see the same interval. Choose **Export report** for JSON or **Export issues** for CSV. The example has four generated episodes. You can download its input under **File format and limits**.

To examine your own data, choose **Try product** on the homepage, then drop a JSONL or CSV file onto Overview. In the detailed Trajectories tool, the analysis clears when you leave that view. Export before switching tools. Choose **Kinetic** in the sidebar to return to the homepage.

## Make three decisions

Choose **Try a sample review** or open the [temporary review](http://127.0.0.1:4174/?sample). You asked for a single move from red to blue. Each final frame passes. Which entire sequence would you keep?

1. Choose **Inspect next take**. The moving view opens beside the ending. Green moved first. Select **Incident**, then **Loop at ½×**. Choose **Claim review → Exclude**.
2. Inspect the next take. Red settled, moved out and came back. The initial placement check and the ending both missed that movement. Use the timeline to check the later change and exclude this take.
3. Inspect the stable transfer. Check that only red moved and it stayed in blue. **Claim review → Approve** records your choice. The summary compares the ending, full motion and your decisions.

The portable edition uses pixel reports measured from these three simulations at packaging time. The server keeps each practice project in memory for up to 15 minutes. **Reset sample** clears your choices. **Exit sample** closes the project. Practice decisions cannot enter a release. The sample never opens a camera, uses a microphone or reads a personal review queue.

## See why time matters

**Check the task.** In sample review, the submitted instruction comes from the local parser. The separate **Saved Sarvam example** shows a synthetic Hindi command for that same task. Click **neele** to see its speech time. Choose **Compare all four tasks** and select a row to seek in the motion. The two clocks are independent.

**Test another explanation.** In **Replay → Wrong bin**, choose **Save to review**. Only red to gold fits the motion. Kinetic retains the requested red to blue and blocks approval. In **Validation → Instruction and motion**, choose a correction or the two-transfer prompt to test how the interpretation affects a fixed set of clips.

**Start in Replay.** Choose **Compare ending**. Red ends in blue, but green moved first. Click **Loop decision**. The endpoint stays fixed while the operator’s extra move repeats. Use the word buttons to inspect the saved speech timing. Speech and motion have separate clocks.

**Choose Exit and return.** Red reaches blue, stays long enough for a successful first decision, leaves and returns. The first decision and final picture both pass. **Loop change** shows the later movement that blocks approval. Use either slider and the arrow keys to inspect one frame at a time. **Save to review** runs an independent visual check against the stored trace.

**Try three compressed videos.** Open **Capture → Batch videos → Try three synthetic clips**. Keep **Local rules** and the default red-to-blue instruction. Click **Check instruction**, then **Confirm & run 3 clips**. Keep the tab visible. Open **Review this batch**. One transfer should be eligible for review. The other two should be held for a camera shift and movement of the wrong block. Inspect **Mat alignment → Peak** on the shifted take. Review decisions remain local to this browser.

**Check repeatability.** Open **Validation** to inspect controlled motion, alignment and post-placement trials. Under **Recorder**, run the bundled example to align a demonstration to a synthetic external frame index. Repeat with a missing row. The second run should reject the mapping.

## Scope and data

This portable edition runs on 127.0.0.1 port 4174 with a separate browser queue from the full station on port 4173. It uses saved speech examples and the local parser. Live Sarvam services are omitted. Adding an API key to this folder has no effect.

Device capture is optional and requires an operator. Only use consented material. Browser storage is temporary. Exported evidence can contain private images, transcripts and notes. Simulation takes stay out of the accepted recording index. Clear local test takes after a shared demo.

The separate spoken-instruction capture tool is a controlled single-station pilot. A stable overhead view, two colored blocks and fixed zones are required. The system cannot verify a physical grasp, robot safety or events outside the captured interval. Results on synthetic data do not establish real-world accuracy.
