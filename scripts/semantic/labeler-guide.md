# Kinetic · Label your own recordings

This desktop companion runs the Kinetic recovery and semantic labelling pipeline on a prepared dataset. It needs Node.js 22.13 or newer and FFmpeg. The bundle contains the runner, its bundled dependency and license, and an optional Python converter. No npm install, Kinetic account or local web server is needed.

## 1. Prepare a compatible recording

Extract this toolkit on your computer in a private, writable directory. Keep the toolkit outside the dataset folder. Run the commands below from the extracted directory, replacing `./prepared` with the path to your prepared folder. Quote paths containing spaces.

A prepared folder contains one `field-*.json` and its MP4 clips at the same level. For a raw LeRobot v2.1 or v3.0 snapshot, use the included converter locally with Python 3.12, PyArrow 20, NumPy, FFmpeg and ffprobe. For published recordings, supply your real dataset identifier, full 40-character revision and license. Use a new destination directory. Each prepared project must fit within 500 episodes and 25,000 rows. For UR5 recovery comparisons across a recording cut, preserve the original pre and post segment tags in meta/segment_tags.json.

Use **Open LeRobot folder** on the website to preview the raw cameras or inspect from the terminal. Inspection does not decode video or write files.

```sh
python3 field.py ./snapshot --inspect
```

For a large folder, select **Choose recordings** to work in batches that keep tagged cuts together. For v3.0, run `python3 field.py ./snapshot ./kinetic-index.json --catalog` with a new output filename. Select **Open index JSON** in the browser. Copy the generated commands or pass the same original episode IDs to inspection and conversion, for example `--episodes=15,16`. Use a separate directory for each batch and keep the source metadata unchanged. The receipt includes selected v2.1 sample files or all v3.0 telemetry shards and all camera files used for that batch. Verify against the same source folder before labelling. Never combine batches from different selection sizes without checking for duplicate recordings.

Check the counts and restore missing recordings before converting. All cameras are required by default. To choose an explicit subset, repeat `--camera ROLE` on both commands for each included view. For instance, `--camera wrist` keeps just the wrist camera on a compatible SO-101. Keep both global and wrist views for UR5. The converter checks source timing and decodes the selected files during conversion. Choose a new destination outside the snapshot.

For unpublished data, run these commands instead of supplying repository details. Add the selected camera switches to the conversion command. Verification reads the selection from the prepared folder.

```sh
python3 field.py ./snapshot ./prepared --local
python3 field.py ./snapshot --verify ./prepared
```

The local ID depends on the consumed files and sample layout. Use **Local source** after import to download the receipt. Keep the originals for comparison. Local mode does not grant a license or imply permission to share data.

For a published dataset, keep its pinned revision and license.

```sh
python3 field.py ./snapshot ./prepared --repo OWNER/DATASET --revision FULL_COMMIT_SHA --slug arm --name "Arm recordings" --license LICENSE
```

Labelling is calibrated for 30 Hz tabletop tasks with a red cylinder and blue cube. UR5 recordings need global and wrist views, with target pose and binary gripper controls. SO-101 recordings need a wrist or handeye view, with six named joints. A matching schema alone cannot establish camera framing, object identity or physical success. For a different task, use motion review without these semantic models.

## 2. Verify and preview offline

```sh
node label.mjs ./prepared
node label.mjs ./prepared --preview
```

The first command checks manifests, camera bytes, timing, channel mapping and existing proposals. It does not write files. The second extracts the selected images and creates a private `preview-*.html` beside the runner. Open it locally. Check every image and source task before allowing inference. It displays wrist frames and the two tabletop frames for each comparison. An incomplete grip or missing camera can prevent labelling. Motion review may still be available.

## 3. Generate proposals

Use the following command only if you have authority to share the selected evidence and use credits on your own Sarvam account. The runner sends selected wrist and tabletop crops, task text, derived observations and proposed instructions directly to Sarvam. Full source videos stay local. These calls can cost money.

```sh
node label.mjs ./prepared --use-credits --send-crops
```

Enter your own Sarvam key at the hidden terminal prompt. The companion also accepts SARVAM_API_KEY from the process environment. Keep keys out of command arguments, the browser, the dataset and downloaded files. Neither an account nor a key is included. The runner uses a local estimated budget of ₹9 across runs in this copy. To lower it, append e.g. `--limit-inr 3` to the live command. This estimate does not enforce a billing limit at Sarvam. Token counts and provider pricing can differ.

The runner validates the proposals and writes `kinetic-labels.json` next to the original manifest. Existing label files are never overwritten. No instruction is automatically approved.

## 4. Review and export

Return to Kinetic, choose **Open my data → Open LeRobot folder** and select the prepared folder again. Inspect the video and each proposed label. Confirm supported instructions, flag concerns or exclude material. Use **Prepare split** to export confirmed examples and **Export review** to retain your decisions.

## Storage and recovery

- Commands without the two live flags make no provider requests. To regenerate from a complete local response cache, use `node label.mjs ./prepared --cached`. Missing requests stop this mode. No responses are bundled.
- The hidden `.runtime/semantic` directory beside the runner holds crops, model responses, a local cost meter and a job lock. Previews include actual robot imagery and task text. Keep these files private. Do not publish this directory or repack a used copy for someone else.
- After an interruption, make sure no job is running before removing a stale `.runtime/semantic/job.lock` directory. Rerunning a live job reuses already saved responses. An existing preview can be reopened or removed before regenerating.
- To remove local evidence, delete the preview files and the extracted toolkit, including its hidden cache. This also clears the local meter and stops cache reuse. The prepared dataset and results remain in their separate directory.
