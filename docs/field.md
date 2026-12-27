# Review physical robot data in Kinetic

Open **Try product**. The dataset title switches between three pinned LeRobot datasets. The two-object UR5 and red cube SO-101 recordings have a fixed and a wrist camera. The blue cube SO-101 set has a wrist camera. Choose **Motion audit** for the trace checks below or **Training labels** to inspect [Sarvam evidence and labels](mining.md). One row and one frame in each view share the same episode index and frame slot. The camera follows the media clock while playing. Pause and use the sample buttons to inspect individual frames. The viewer follows the timing supplied by the publisher. It cannot measure physical capture latency.

## What to inspect

1. **UR5 → Episode 00 → frames 20–21.** The measured TCP rotation vector changes by 6.279 rad in component space. Under the [UR rotation-vector convention](https://www.universal-robots.com/articles/ur/programming/axis-angle-representation/) the change in orientation is 0.40°. The same orientation has multiple representations. Check the encoding before dropping a motion. Only the pinned UR5 profile interprets channels 3–5 this way. It converts each rotation vector to a unit quaternion, calculates twice the arccosine of the absolute clamped dot product and flags component distances above π with angular change at most 5°. We found 42 measured and 57 target transitions, which may overlap in time. These are advisory. For the remaining rotation transitions, the UR5 check compares angular change against a robust per-episode threshold in degrees, using the active median, median absolute deviation and upper percentile. It replaces separate spike checks on the three rotation components. The traces retain original components. The gripper command is binary and the measured opening is continuous. Joint angles q1–q6 have no paired command.
2. **Filter episodes → Paired → Episode 13 → Same run.** Episode 14 follows a human intervention omitted by the publisher. The 53 published episodes include 19 pairs and 15 full recordings. EvntCN supplies training data only. A hypothetical validation selection of every fifth episode would share six original recordings with training. Kinetic first assigns every fifth distinct recording to validation, then excludes individual episodes based on review. With everything pending included as draft, this gives 44 training and 9 validation episodes with zero shared source IDs. This check cannot establish independence across subjects, scenes or adjacent sessions.
3. **SO-101 → Episode 27.** Inspect the opening dwell and the ending from frame 349 to 421. Both the six commands and six observed channels stay constant in each interval. Optional trimming keeps six samples of context plus the boundary pose. Across this dataset, 74 intervals in 48 episodes yield 1,964 candidate rows out of 19,178. Keep pauses needed by the task. The publisher describes these demonstrations as successful.
4. **Repeated frames** cycles through consecutive identical decoded images in the source wrist stream. Of 703 such pairs, 695 have unchanged logged state. These are observations, with no automatic exclusion. Re-encoded viewing copies can have slightly different pixels.

## Focus on a review queue

Open the [UR5 ready queue](http://127.0.0.1:4173/?station&set=ur5&episode=14&labels&queue=ready) with a fresh review. Choose **Focus** beside the filter. Episode 14 starts at F234. **Next episode** opens episode 16 at F155 because episode 15 falls outside this queue. Use **Queue** to find any episode or change the filter. The arrows by the episode number navigate the filtered list. The arrows below the video step one sample at a time.

- Drag the playhead under the film. White ticks mark grip samples in Training labels and an amber tick marks a saved flag. Desktop reviewers can check the recorded task and the active camera’s source frame beside the decision. On a phone, tap the chart icon to jump to the signal trace, then **Back to episode** to return to the same sample.
- Shift + ← and Shift + → move between episodes in Focus. Esc restores the list. These shortcuts leave text fields, sliders, selectors and open dialogs alone.
- Confirm or flag a proposed label only after checking the footage. **Undo** restores the last decision and its queue. Entering or leaving Focus keeps the current frame and camera. Focus is temporary. Save the project in this browser or export review JSON to keep the decisions.

The same controls work in Motion audit and with a prepared recording folder. With two camera views stacked on a phone, scroll below both to review the proposal.

## Pair camera views

Open [episode 16 at the blue cube grip](http://127.0.0.1:4173/?station&set=ur5&episode=16&labels&pair&frame=155&camera=wrist). On any two-camera episode, choose **Pair** to place scene and wrist views on the same episode timeline. The scene appears first even when the folder lists the wrist first. On phones the cameras stack. The D1V1 recordings have a single wrist view.

- **Play grip 1** covers F125 through F275 on this episode. Change playback speed, scrub or step through the gripper trace. Pause and wait for **Aligned at F…** before comparing images. That message requires both clips to have an image ready at the requested sample.
- Select a view to pause and choose the camera used for a new flag. Reopening a flag preserves its pin until you explicitly move it. **Source** is the original video frame, including the episode start offset. **Frame link** opens a copyable URL for a paused reference episode. It includes the dataset, episode, display mode, sample and selected camera. Local folders, project IDs, notes and decisions stay out of the URL. A loopback address works only on the same computer.
- Open [SO-101 episode 23 at F1](http://127.0.0.1:4173/?station&set=so101&episode=23&labels&pair&frame=1&camera=handeye). The wrist image at source frame 9,581 repeats its predecessor while the fixed image differs. **Next repeat** jumps within the selected camera, wrapping at the end. Repeats come from the original decoded images and do not automatically exclude data.
- Both prepared clips use the same sample index. During playback Kinetic compares the media clocks and indicates a one-frame difference. If they drift further apart it stops both and tries the earlier sample. If a clip is missing, short or stalls, retry or choose one view. The browser can present images at slightly different times even when media clocks agree. The check cannot establish hardware synchronization or physical contact.

The **Paired** queue filter identifies related cuts of one recording. **Pair** above the player shows two views of one cut.

## Review repeated wrist images

In **Training labels**, choose **Filter episodes → Repeated wrist** to see episodes where a grip image used by Sarvam Clef matched the previous decoded source image. Open the review queue to search for a frame such as F144. In a calibrated recording without labels, use **Grip timing → Filter grips → Repeated wrist** to check the equivalent samples before inference.

1. Open [D1V1 episode 1](http://127.0.0.1:4173/?station&set=d1v1&episode=1&labels&queue=repeats) and select **Wrist image repeats at F144**. Clef saw a crop from source frame 540. F142 through F145 have identical wrist pixels. Choose **Next change** to see F146 with the trace.
2. Open **Inspect 5 changed channels**. During those three steps the gripper state stayed constant. The shoulder lift measurement changed twice. Select its state change at F145 to jump to the end of the largest step on that axis. Values retain the recorded units and signs. Counts include any change, even a small one.
3. Open [SO-101 episode 7](http://127.0.0.1:4173/?station&set=so101&episode=7&labels&queue=repeats). Select **Wrist image repeats at F225**, then **Compare both cameras**. The fixed view changed on this sample. Pause before comparing or pin a view for a flag.
4. Download **Repeat JSON**. The `kinetic.wrist-repeats.v1` report covers repeated samples across the recording before filters, exclusions and trims. It contains input and clip hashes, source frames, gripper readings, channel changes and, when present, the run and Clef references. It omits footage, paths, instructions and review notes. Use **Verify file** to regenerate the report locally and compare every byte. This checks consistency with the loaded inputs. It does not authenticate the source or re-decode original footage.

Repeats come from the prepared source index. Re-encoded previews can differ. Repetition alone cannot establish timing errors, failed grasps or incorrect labels. Inspection leaves decisions and training eligibility unchanged.

## Grip timing

Open **Grip timing** above the signal trace. Pick **UR5 → Episode 16** for an example. The first wrist frame shows the close command at F137. The middle frame at F155 supplied the crop for Sarvam Clef. The third shows F170, the first frame that met the sustained 90% travel rule. The blue cube is clearer in the earlier image.

- Drag the graph or use the arrow keys to change the third frame. Select **50%** for F157 or **90%** for F170. Open any frame in review to see the wrist recording, action and measured gripper state together. The open command at F257 ends this interval.
- The dashed outline shows the middle frame's crop region, starting 11% from the left and 30% from the top and spanning 78% of the width and 70% of the height. Encoders may round the edges differently. An unlabelled recording shows a wrist sample without a model prediction. Opening the tool never submits another image for inference.
- Use **Image before 50%** to inspect images that precede the measured midpoint. **Limited signal** finds short intervals, shallow movement or missing sustained crossings. These filters span the current dataset. They leave episode decisions and training eligibility unchanged.
- **Timing JSON** exports all intervals, including limited signals. It records the CSV and manifest digests, channel map, source and clip frames, camera checksums and measurement parameters. A labelled run also includes the saved wrist prediction IDs and colors. The report contains no clips or review notes.
- **Verify file** regenerates the timing report from the open recording and compares the original download byte for byte. Use the same manifest and label run. The check covers consistency with the current project. It cannot certify the author, physical contact or task success.

### How the measurement works

The comparison uses calibrated 30 Hz camera and gripper layouts. UR5 intervals follow binary close and open commands. The SO-101 estimate uses one qualifying valley in the command signal, so some motion can precede the estimated interval. An unfamiliar task can still use this measurement when the physical layout matches. Semantic mining retains its separate task and evidence checks.

For a closing interval, Kinetic computes the largest three-sample median over the preceding 15 samples, bounded by the previous opening. This is the high reference. It computes the lowest three-sample median in the first 45 samples after closing begins, stopping before the opening sample. This is the low reference. The measured travel fraction at a wrist frame is `(high − state) / (high − low)`. A fraction outside 0–1 is possible.

Starting at the last window that reached the high reference, each crossing requires three consecutive state readings at or below its threshold. Kinetic reports the first frame of that sustained run. It withholds a complete measurement when there are fewer than five command samples, fewer than three baseline samples, a change no larger than 10% of the episode range or a missing sustained crossing. The result describes this trace and these sample windows. Avoid using it as a latency estimate or a success label.

| Recording | Command intervals | Measurable | Wrist frame before 50% | Limited |
| --- | ---: | ---: | ---: | ---: |
| UR5 | 78 | 77 | 65 | 1 |
| SO-101 red cube | 50 | 50 | 0 | 0 |
| SO-101 blue cube | 50 | 48 | 0 | 2 |

The UR5 pulse in episode 22 lasted one sample. Blue cube episodes 9 and 43 had small local excursions. The source commands, model selections and supervised windows remain unchanged. Run `python3 -B tests/robotics/test_field_timing.py` from the installed source tree to recompute all 178 intervals from the CSVs and check their camera and label references.

## Review queue

Select **Queue** above a recording or **Review queue** above an action log. The queue follows the active view. **Motion audit** concerns the recorded motion. **Training labels** concerns the proposed instruction. The numbers in the queue count original rows before trimming. Opening a queue never approves anything.

- **Ready** shows episodes you can act on now. Training labels puts eligible recoveries first. A motion you already kept may still need a label. Inspect the wrist frame, command and measured state before confirming.
- **Needs attention** lists flags that block another episode first, followed by other flags, linked recoveries, data holds and withheld labels. A disputed earlier pick pauses its dependent label even if someone confirmed it. Open the earlier flag to investigate. Reopening that flag restores a paused confirmation if no other holds apply.
- **Reviewed** shows completed keeps and exclusions. Reopen an episode to change its decision. In the training view a keep needs a matching confirmed instruction to count here.

Search the queue by episode number, note, issue, flag, recording ID or task. A number such as `#14` matches an exact episode. Use the arrow keys to change the highlighted result and Enter in the search field to open it. On a phone tap an episode to preview it, then open it or go back to **Results**. The preview checks the camera file and presentation time for the selected image. The graph displays the logged signals at that sample. For logs without cameras, only the trace is shown.

Opening a result takes you to the full corresponding queue. Decisions advance through that queue. Search text is temporary and never enters the URL or an export. **Pending** in the filter still includes undecided items that have a hold. For work you can confirm now choose **Ready**. The split always considers the entire dataset and applies its own eligibility checks.

## Back up and restore a project

1. After **Inspect evidence** attaches Sarvam proposals, select **Save project**. Saving the labelled copy leaves any earlier motion project intact. A keep from the motion review still requires label confirmation. Wait for **Saved**.
2. In [Projects](http://127.0.0.1:4173/?station=projects), choose **Back up** beside the saved review. Check the recording, file size and progress. Choose **Download backup**. Keep the unencrypted ZIP private, including any reviewer comments. A concurrent change in another tab stops the download until you reopen the latest version.
3. On the receiving browser or station, open **Projects → Restore backup** and select the original ZIP without extracting it. Verify the preview, name the copy, then choose **Save and open**. This creates a separate project with its own ID. Cancelling the preview leaves the library unchanged.
4. Reopen the project and inspect the recorded task, active episode and review. Filters and Focus are temporary. Make the same choices in **Prepare split** to reproduce a training export.

| Project type | Contents alongside the review |
| --- | --- |
| Prepared folder | Original field manifest, required camera clips and attached `kinetic-labels.json` if present. Unrelated folder files stay out. |
| Action log | The original log bytes under `actions.csv` or `actions.jsonl`. |
| Installed reference | Dataset key, manifest checksum and saved model run. The receiving installation must have this version. |

The backup includes the project name, episode, review mode, decisions, notes, flags and label confirmations. An inventory records each payload's size and SHA-256. Kinetic checks the source, model run and decisions using the normal import rules. It reconstructs the uncompressed archive and checks every byte before offering to save. Import runs locally and makes no requests to Sarvam. A matching checksum cannot establish who made the backup. Only open backups from trusted sources.

Imported recording files are limited to 256 MiB per project, with up to 8 MiB of review JSON and a 2 MiB index. A repacked archive or training split ZIP cannot restore a project. **Export review** is the smaller option for people who already have identical recordings and the matching label file. It contains the run identifier but no camera clips or label file.

## Export and resume

Keep, exclude, add notes or undo. Export review downloads local decisions. Import that JSON on the matching dataset to resume. Use **Save review in this tab** on an installed dataset for reload recovery, or export before refreshing. Select **Save project** to keep a local project with its imported files, decisions and notes. Wait until the station says **Saved**. Other people using the same browser profile can access those files. Unsaved imports stay in memory. Export important decisions before replacing the dataset or closing the tab. Notes can contain sensitive information. The review and draft ZIP stay on your device unless you share them.

**Prepare split** exports only kept episodes unless you explicitly include pending ones. Holds and exclusions always stay out. No trim runs by default. The ZIP contains numeric train and validation CSVs, review JSON and a manifest with the pinned source, camera files, SHA-256 of the viewing copies, frame offsets and half-open intervals. Original frame numbers and timestamps survive trimming. To locate a source image, add its camera offset to the CSV frame number. Video is separate by default. In a semantic split with NumPy arrays, **Camera inputs** shows the model input shape. Select the camera checkbox to copy the full prepared clips for just the selected episodes, even when trimming the numeric rows. [Read camera batches](mining.md#camera-observations). Where no source groups are supplied, Kinetic partitions by episode without a guarantee against related recordings. Check that both sets contain enough reviewed examples before training. The files are working inputs for a data pipeline, separate from signed-in team approvals.

The motion audit uses local calculations. Separate batch inference uses selected image crops and task metadata. The station reads those results offline. The separate [motion forecast](mining.md#test-the-export-on-a-held-out-command) measures held-out command error on the drafts. No robot was controlled. The results cannot establish task completion or robot safety.

### Compare two reviews

Open the same recording on each computer. Use **Export review** to pass decisions and notes as a JSON file. On the receiving side, use **Import** while the matching project is open. Kinetic compares the reviews whenever a project or tab copy is active, or the current session already contains decisions or notes. A clean, unsaved session restores a matching review directly.

1. **Compare reviews** lists differences by episode with conflicts first. Choose a row or use the episode selector on a phone. Compare the recording, action and state trace with both decisions. If two flags pin different frames, switch between the current and incoming images. Each image is checked against the recorded camera file.
2. New contributions are selected initially. Choose **Current** to skip an addition. A pending entry leaves your work intact. A motion-only keep preserves a confirmed instruction. An incoming confirmation can add training rows. Accept reviews only from people you trust. Matching the recording and proposal does not verify who wrote the review.
3. Resolve each conflict explicitly. Select the decision and note independently. **Use both notes** joins the two messages when they fit in 600 characters. A confirmation or flag always stays attached to its own evidence. Watch the estimated full-length row count and linked recovery holds. A disputed earlier pick can pause a later confirmation while retaining the decision.
4. Download the current review from the top of the comparison for a backup. **Apply merge** updates the active review together. Saved projects autosave in this browser. **Cancel** leaves everything as it was. **Replace instead…** asks separately before replacing the entire review, including clearing work where the file has pending entries.

The resulting **Export review** and **Prepare split** use the new decisions and recompute the active holds. Keep the original reviews separately if you need each contributor’s notes and decisions. For review assignments and access controls, see the [team workspace](workspace.md).

### Resuming a prepared folder

Keep the original field manifest and clips with the review. Kinetic checks the SHA-256 of the manifest when importing a review from a prepared folder. This prevents transferring a decision to the same revision converted with different cameras or changed action values. Renaming the folder is fine. Reformatting the manifest changes its checksum. The check does not establish the identity of the reviewer.

Older folder projects already include this checksum in saved source information. Reopen the project and export a fresh review JSON. For an older external review with no checksum and no saved project, review the episodes again before training.

## Prepare a local LeRobot snapshot

Choose **Open my data → Open LeRobot folder** and select the snapshot root containing `meta/info.json`. The review station has the same folder picker. You can play the first available MP4 in each view, check the declared sample counts and choose which cameras to include. The previews are independent. For v2.1 the browser matches episode IDs to paths. For v3.0 it counts the MP4 files present. Only the offline converter reads the Parquet index to determine exactly which episodes those files cover.

Download **field.py** or use the copy in the source tree. Work on a local copy of a snapshot you have permission to process. Keep the metadata, segment tags, Parquet files and camera paths intact. Use ordinary files within the snapshot root. The converter rejects links outside it. Use Python 3.12, PyArrow 20 and NumPy for inspection. Conversion also needs FFmpeg with libx264 and ffprobe.

### Choose complete recordings

Select **Choose recordings** to focus on a small batch or open a snapshot larger than 25,000 rows. The four figures at the top describe the full source. The batch panel shows the selected rows and original episode IDs. Preparation stays off until the selection fits.

1. For LeRobot v2.1, Kinetic reads `meta/episodes.jsonl` in the browser. For v3.0 on the full station, select **Read local index**. Only `meta/info.json` and the episode index Parquet files go to the local converter at this step.
2. On the guest site or portable reviewer use **Use an offline index** for v3.0. Run `python3 field.py ./snapshot ./kinetic-index.json --catalog` locally, then **Open index JSON**. Choose a new output filename. This numeric map contains IDs, episode lengths, camera chunk and file indices and SHA-256 hashes of the metadata. It excludes tasks, footage, samples and paths. Keep it private. The browser checks it against the selected index. Preparation reads the original index again.
3. Set **Recordings per batch**. Use **Next** or enter an original episode ID and select **Find batch**. Episodes sharing a source in `meta/segment_tags.json` stay together, even when separated in the index. Untagged episodes count independently. Verify your source tags before splitting. Kinetic cannot infer undocumented links.
4. Choose cameras, then prepare and save a separate project for each batch. **Change selection** unlocks the picker after preparation. Keep the batch size and source fixed to avoid overlapping projects. To find the same batch later, use its first episode ID and the same batch size. Reopen the saved project to retain decisions. Each split and forecast covers one project.

For the recorded UR5 dataset, enter episode 16 with one recording per batch. The selection includes episodes 15 and 16, all 745 rows and both sides of the cut. The command line accepts the same original IDs. A partial source group is rejected.

```sh
python3 field.py ./snapshot --inspect --episodes=15,16
python3 field.py ./snapshot ./pair --local --episodes=15,16
python3 field.py ./snapshot --verify ./pair
```

The planner accepts up to 10,000 episodes and 5,000,000 rows in the source index. A batch fills in order of first episode ID until the next recording would exceed the selected count, 500 episodes or 25,000 rows. An oversized recording occupies a blocked batch so you can reach the next one. File and byte limits still apply. The v2.1 JSONL limit is 8 MiB. The v3.0 browser selection uses up to 4,096 index files and 64 MiB of metadata. A batch can exceed the CSV or video budget even if its row count fits. Choose fewer recordings or cameras.

- v2.1 batches read the standard per-episode Parquet tables and MP4s for the selected cuts. The receipt covers those files and the original metadata.
- v3.0 batches read all telemetry shards in blocks, check the declared episode counts and retain samples only for selected IDs. The converter checks for overlapping camera spans across the index. Shared MP4s can include other episodes. Their first frame in the preview can precede the selected cut. The receipt includes the full telemetry files and the camera shards used. Verification checks the original batch, without decoding video again.
- Signal values, timestamps, tasks and camera decoding are checked for the selected episodes. The other recordings still require their own review. The project does not combine or deduplicate exports across batches.

### Prepare on this computer

For unpublished recordings, use the full station on macOS or Linux. Open the folder, choose views and check the file count and size shown under **Private recording**. Review that selection before choosing **Prepare on this computer**. Previewing alone keeps the files in your browser. The website and portable reviewer support the command line instead.

- Kinetic copies the index, optional segment tags, telemetry tables and MP4 files for selected camera streams to a private temporary directory on the same computer. The converter runs as a separate process. It uses installed Python tools or a cached offline uv environment. It makes no Sarvam requests, installs nothing from the network and never modifies the originals. Use a trusted machine and trusted recordings. This is local processing without a virtual machine or a container.
- One preparation can run at a time. The station allows up to 1 GiB across 4,096 files, 500 episodes, 25,000 rows, 256 MiB of output and 15 minutes per job. Leave at least the input size plus 512 MiB of disk space free. Progress counts source files during timing checks and individual clips during encoding. **Cancel preparation** or close the dialog to stop. The station removes temporary copies after completion, cancellation or failure. A power loss or forced process termination may leave a `kinetic-prepare-*` folder in the system temporary directory.
- The station compares the source hashes to the actual transferred bytes and checks the output manifest and camera digests. The browser verifies the returned preparation again. Choose **Download prepared ZIP** for a reusable copy. Extract it before using the desktop labeler or verification commands. The ZIP contains the manifest, action and state rows and aligned camera previews. Keep the original recordings separately.
- Choose **Open in review** to inspect the motion audit and **Save project** to return later. For compatible recordings, open **Inspect evidence** to check the images selected for labelling. Sharing with Sarvam requires a separate choice.

For published data, expand **Command line & dataset attribution** and choose **Build conversion command → Hugging Face**. Use the actual repository ID, full revision and license. Use the same command-line panel for the manual fallback if local dependencies are missing or the selection exceeds the station limits.

### Inspect without encoding

```sh
python3 scripts/robotics/field.py /path/to/snapshot --inspect
```

This reads samples, camera spans and paths without decoding or writing files. It checks the episode index, contiguous frame numbers, timestamps, action and state vectors, and counts source groups and missing files per view. One missing v3.0 MP4 can affect many episodes. Use `--inspect --json` for relative paths and counts. A successful inspection exits with code 0. A missing required file or invalid input exits with code 2. Video frame rate, decodability and proxy checks run during conversion.

All declared views are required by default. To omit a view, pass one `--camera` per retained role to **both** commands. Use the final component of the video feature name. For example, the blue cube snapshot used here has three local wrist files covering all 50 episodes. Seven front files were absent from our local copy. With `--camera wrist`, the 21,601 samples could be reviewed with wrist footage. Keep both `--camera global --camera wrist` for UR5 semantic labelling. Dropping the global view leaves motion review available. Selection keeps the original feature order, episode IDs, group tags and frame offsets.

### Convert the selected views

Use **Build conversion command** in the inspection panel. Select **Private recording** for an unpublished collection or **Hugging Face** for a pinned dataset. Choose a new destination outside the snapshot. Use the same camera switches you inspected.

#### Private recording

```sh
python3 scripts/robotics/field.py ./snapshot ./prepared --local
python3 scripts/robotics/field.py ./snapshot --verify ./prepared
```

You can add `--name "Assembly shift 2"` and `--slug arm` to the first command. Without a name, the folder opens as **Local recordings**. No account or remote repository is needed. Add `--local` to `--inspect` to calculate the source ID before encoding. Use `--json` with inspection or verification to read the result from another tool.

Open the prepared folder. **Local source** beside the episode count shows what the converter read and what Kinetic checked on import. **Download receipt** saves file categories, sizes, SHA-256 values and counts, without images, samples, task text or folder paths. Treat receipts as private because they can identify a recording. The full prepared folder and training splits include task text, source recording IDs and relative camera paths.

- The local ID covers file hashes for the metadata actually read, telemetry Parquet files and selected original videos, plus the exported CSV and episode layout. The layout includes timing, tasks, source groups, camera roles and offsets. Each shared video file is counted once. Renaming the snapshot root or changing the display name preserves the ID. Adding files to an excluded camera view leaves it unchanged. Editing the index changes the ID.
- Import checks the source record internally, recomputes the prepared CSV, layout and clip list hashes, and reads each MP4 to check its digest. The separate manifest checksum binds decisions to that exact preparation. Reopen the original project or use the original manifest when resuming.
- Use `--verify` to compare the prepared folder to the original files on disk. Keep the original layout. The check repeats the source hashes, rebuilds the sample and episode index and checks the prepared clip hashes. It reads the camera selection from the manifest. It does not repeat video encoding, prove the identity of the publisher or measure physical capture latency. Keep a trusted copy of the ID and receipt for comparison.

**Prepare split** carries the local record into the ZIP. After extraction run `python3 read_training.py . --verify-source ../prepared` to match both retained CSVs and the included episodes’ camera references against the original prepared folder. This works for motion and semantic splits. Checking a draft does not approve it. See [training verification](mining.md#checking-a-local-source). Local mode marks the license as `NOASSERTION`. Keep actual terms and attribution with the recordings. Use the published path when distributing a licensed reference dataset.

#### Published recording

Supply the actual Hugging Face dataset, revision and license. Kinetic records what you provide and does not contact the registry to verify it.

```sh
python3 scripts/robotics/field.py /path/to/snapshot /path/to/new-folder \
  --repo OWNER/DATASET --revision FULL_40_CHARACTER_COMMIT_SHA \
  --slug arm --name 'Arm recordings' --license CC-BY-4.0
```

The converter stages the clips before writing the field manifest. It will not replace an existing output directory. Select **Open prepared folder** in the inspection panel or **Open LeRobot folder** and choose the newly prepared directory, one manifest per folder. The browser verifies video digests. The converter expects standard LeRobot v2.1 episode MP4s or v3.0 indexed camera chunks, contiguous zero-based frame numbers, regular 1–120 Hz timing, one task per episode, one to six cameras with distinct names and numeric action and state arrays. It converts telemetry to float32 for export. Per-project limits include 25,000 telemetry rows, 500 episodes, 64 channels per vector, 8 MiB CSV, 15 MiB manifest and 64 MiB per proxy. Use the raw log importer to inspect incomplete trajectories. In the full source package, run `npm run audit:field` to reproduce the bundled audit summaries and draft ZIPs.

When there is no label file, open **Ready for label mining** to check which camera and action channel will supply the grip evidence. A **Motion audit only** message explains any incompatible metadata. The [mining guide](mining.md#supported-30-hz-recordings) lists calibrated channel names, camera roles and tasks. Reordered channels and sparse episode IDs keep their source order in the CSVs and arrays.

## Attribution and changes

- [EvntCN, UR5 Pick-and-Place](https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj/tree/cf97f1fe4c89049a58195ff6ef3c95fbaf079f39) · LeRobot v2.1 · 20,613 rows at 30 Hz. Source and segment relationships come from the publisher’s segment tags.
- [Z0217, SO101 Pick Cube Dataset](https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset/tree/b9561855e37f51239ef81539744063e2039aacea) · LeRobot v3.0 · 19,178 rows at 30 Hz. See also Zhao et al., [Learning Fine-Grained Bimanual Manipulation with Low-Cost Hardware](https://arxiv.org/abs/2304.13705), 2023, and the [LeRobot team](https://github.com/huggingface/lerobot), 2024.
- [Luc Salommez, SO-101 cube pick-and-place D1 v1](https://huggingface.co/datasets/lsalomme/so101-d1v1-cube-pick-place/tree/e1f5a9e312bcef6686021c386e0b5eab6c61f32c), 2026 · 21,601 rows across 50 episodes. The station includes the wrist camera only.

All three datasets are licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). Kinetic flattened selected Parquet columns into numeric CSV, split camera streams by episode, encoded silent H.264 viewing copies at up to 640 pixels wide, and generated independent annotations and suggested partitions. Preserve credit, source links, license and change notices when sharing. No publisher endorsement is implied.
