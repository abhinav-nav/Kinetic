# Review a recovery and prepare training data

Select **Try product** or **Training labels** in the station. The three published datasets contain 153 physical episodes, 61,392 timestamped rows and 256 video clips. Reviewing these datasets uses saved Sarvam responses and needs no key. Use **Save project** in the same browser, or **Export review** for a portable copy. Importing the matching JSON restores decisions on the same dataset. This workflow records local decisions, separate from the team's signed approvals.

## The recording that changes the task

The UR5 source instruction names a red cylinder and a blue cube. Compare the last recorded frame of episode 15 with the start of episode 16. The blue cube has moved. The action between those frames is unrecorded. The next grip closes at F137 and opens at F257. Inspect the blue cube in the wrist view at F155. Check the global view near release before deciding whether “Return the blue cube to the box” is an appropriate instruction. Kinetic preserves the source constraint to leave other objects outside.

The triangle beside each wrist reference plays that grip in context. Playback starts 0.4 s before the closing command and pauses 0.6 s after the opening command, clipped to the recording. **Open F257** on episode 16 goes straight to the opening command. Kinetic uses the external camera when available and the wrist for wrist-only recordings. Check the object's position beyond release. The command itself is no guarantee of a successful placement.

Choose **Review recoveries** to inspect the nine possible re-picks. One includes a one-frame pulse and stays withheld. **Keep** in Motion audit accepts the recording only. **Confirm label** in Training labels also accepts the exact wording. If you kept the motion first, return to **Training labels** to confirm its instruction directly. Reopen an episode to change a decision. **Prepare split** defaults to confirmed labels in this view. Explicitly enabling the draft checkbox can add eligible pending episodes. No draft includes holds, exclusions or flagged semantic labels. Each split includes original CSVs, training CSVs with remapped task indices, a task dictionary, evidence records, source offsets, checksums and review decisions. Video stays separate by default. [Camera inputs](#camera-observations) lets you include full viewing copies. Use the included Python reader on an extracted labelled ZIP.

## Inspect the earlier grip

In UR5 episode 16, open **Compare the cut → Compare wrist grips**. Clef identified blue at F337 of episode 15 and F155 of episode 16. The two buttons show those actual wrist frames. Selecting a frame opens its recording on that camera, including when the matching color was the second pick. An earlier segment outside the queue opens in **All**. A sustained grip and a matching scene change suggest a recovery. They cannot prove identity, physical contact or task completion.

## Check whether a return is supported

In **Training labels**, select **Return conflicts**. Open UR5 episode 43 and choose **Compare the cut**. The proposed instruction says to return the red cylinder. Clef identified red at F128. Prism checked the current colors and box destination and marked them as supported. It had no earlier frames. Select the linked episode 42 button to see the only earlier sustained grip at F169. That object was blue.

Kinetic checks two conditions for each return. A grip on the same color must last at least five frames in the earlier segment of the same recording, and Clef must indicate displacement of that color across the cut. A continuous control cannot supply earlier evidence. Wording that leaves a return action ambiguous also goes to review. This check covers the two supported English object profiles. It cannot identify a particular instance among multiple objects of one color or establish a successful pick.

Five UR5 instructions passed the color and destination check without enough evidence for “return”. Episodes 20, 24, 50 and 52 lack an earlier sustained grip. Episode 43 lacks an earlier grip on red. They account for 2,338 rows. Kinetic retains the proposals and evidence, blocks confirmation and omits the rows from semantic training splits, including drafts. The eight eligible recovery candidates are unchanged. The stricter check reuses the same 267 model responses.

For paired segments, `training/annotations.jsonl` includes `prior_grips` with the earlier episode ID and observed grip events, even if that segment is omitted. The reader verifies the source group, physical frame range, reported color, displacement and action wording. Keep these references separate from training inputs. All review files and label sidecars are local and unsigned. A consistency check cannot authenticate a recording. Recreate older sidecars from a copy of the prepared folder without the old sidecar. Never overwrite the original. Decisions are bound to the original run.

## Flag a label for correction

1. In **Training labels**, pause on the frame that best shows the issue. For instance, open F257 in UR5 episode 16 to inspect the release. Choose **Flag label**. The dialog shows the camera and frame that will be pinned. Choose a reason and optionally add a comment or suggested instruction.
2. **Save flag** withdraws an earlier confirmation or exclusion and blocks this episode from every new split, including drafts and raw splits. It leaves the saved model output unchanged. Existing downloaded archives are independent copies, so export the split again after any change. **Undo** restores the previous decision.
3. Select **Flagged** or the flag counter to focus the queue. The orange marker on the timeline shows the pinned frame. Select **Open** in the flag to return to that view. To relocate the marker, seek to a better frame, choose **Edit flag**, select **Use** for the new frame and save.
4. **Edit flag → Clear flag → Remove and reopen** removes the correction and returns the original proposal to pending review. A withheld proposal stays withheld. A supported proposal may now appear in an opt-in draft. Confirmation is a separate action. Suggestions never become training targets automatically.

**Export flags** downloads one JSONL record per flagged episode. Each record includes the reason, suggested wording, flag comment, model evidence, dataset revision, inference run, camera digest and original and local frame numbers. Camera videos and general review notes are separate. Use **Import** with the same labelled dataset open. The preview shows the existing decisions that would change. Expand a row to inspect its comment or suggestion. Applying the file replaces decisions only on listed episodes and preserves general notes. A duplicate, mismatched or damaged record rejects the entire file. Kinetic checks consistency with local evidence. It does not authenticate the person who prepared the file.

**Export review** retains the complete review, including flags. ZIPs also retain a review file covering omitted episodes. Treat both exports as private if they contain operator comments.

## Review a recovery affected by an earlier flag

If episode 15 is flagged for **Wrong object or color**, **Missing or extra action** or **Insufficient camera evidence**, the grip evidence supporting episode 16 is in dispute. Each flag applies to the earlier proposal as a whole. Its pin records where the reviewer saw the problem. The editor and import preview show the effect before you apply the flag.

- **Linked holds** shows dependent recoveries separately from directly flagged episodes. Select **Open episode 15** inside a hold to revisit its exact camera and pin. Directly flagged episodes stay out of every split.
- A linked hold blocks a new label confirmation and omits the dependent recovery from all semantic splits, even drafts. It leaves the later raw trajectory available for motion review and raw export. A saved confirmation remains in the review file and drops from the active count. The split manifest records the earlier episode, reason, camera and frame under `blockedBy` on the omitted recovery. The Python reader also checks the earlier decision when loading a recovery.
- Resolve the upstream flag or change its reason if the issue concerns only wording, order, destination, recovery interpretation or another non-grip issue. Any saved confirmation applies again. A previously pending label stays pending. Simply leaving the earlier recording out of a split does not invalidate the grip.
- Each time **Prepare split** opens, it starts with drafts off and follows the current review mode. Existing ZIPs stay unchanged. Export again to apply new decisions.

A regression check using the eight eligible recoveries challenged one earlier wrist image at a time. All eight dependent proposals stayed out of the affected semantic splits, covering 2,997 rows across the separate tests. These were test decisions. They do not represent errors found in the source data or change the distributed drafts.

## Review a subset

Use [Review queue](field.md#review-queue) to separate actionable labels from open investigations. For example, the initial UR5 Ready queue has 40 episodes and 16,573 rows. Its first eight entries have a return supported by the automatic checks. Episode 14's preview opens at F234, on the second grip, because that is the proposed return. Another 13 episodes need attention. An eligible proposal still requires a person to review it.

In **Projects**, active confirmation and row counts exclude paused recoveries. Select a linked hold to inspect its source flag. For an older saved project, opening it recalculates these counts without replacing decisions or changing its save date.

**Fewer targets** filters to 19 UR5 proposals that omit a color named in the full task. The evidence dialog highlights the omitted object. This is a prompt for inspection, since the uncut task spans multiple segments. **Eligible** and **Withheld** show the automated checks. Decisions advance to the next pending item in the selected queue, wrapping once. Undo returns to that item. A filter changes what you review. The split is always calculated across the dataset.

Turn on **Save review in this tab** to retain decisions and notes across reloads for an installed dataset. Reopening the same dataset checks the exact source and model run before restoring confirmations. Uncheck it to remove the tab copy for that dataset. Imported customer folders and raw logs never use this feature. Export the review JSON for a durable copy.

## Train with masked action windows

In **Prepare split** expand **Task coverage** before exporting. In the full UR5 draft, six recovery proposals land in train and two in validation. Episode 16 has the only validation instruction absent from training as an exact string. This is a vocabulary check. The same skill can appear under different wording. Keep recordings together when collecting more examples.

Expand **NumPy** to choose the number of observed states and target actions. The default uses the current and prior state with sixteen actions beginning at the current frame. The training folder contains `train.npz`, `validation.npz`, `windows.json` and `coverage.json`. Uncheck the array option for a smaller CSV export. The array data budget is 64 MiB per dataset. Each recording stays in one partition where group metadata is available. Keep robots with different joint layouts separate.

Extract a confirmed ZIP, install NumPy and run `python3 read_training.py . --arrays` there. The bundled reader checks the review, CSV, dimensions, masks, camera offsets and every gather index. From that directory, use the following to assemble a batch.

```python
from read_training import load_windows

data = load_windows(".", "train")
batch = slice(0, 32)
observed = data["state"][data["state_row"][batch]]
targets = data["action"][data["action_row"][batch]]
state_mask = ~data["state_is_pad"][batch]
loss_mask = ~data["action_is_pad"][batch]
task_ids = data["task_index"][batch]
```

Indices are local to one partition and repeat the nearest retained sample at either end. Ignore padded states and compute loss only where `loss_mask` is true. Normalize over valid entries. Fit any normalization statistics on the training partition alone. Read channel names from `manifest.json`, instruction text from `training/tasks.jsonl` and per-episode camera files from the manifest. `camera_frame` already includes the original frame offset. Keep future actions, release outcomes and review evidence out of model observations.

For the combined drafts, substitute `"ur5"`, `"so101"` or `"d1v1"` for `"."` and explicitly set `allow_draft=True` for offline inspection. Run `npm run test:training` from source with NumPy, FFmpeg and ffprobe installed to reproduce the boundary and pixel checks. Across six partitions the default settings give 54,689 complete windows and 2,224 with some padding. Padding only the outer edges of each flat partition would mix episodes in 2,128 windows. Checking every exported row showed zero crossings. The masks exclude 16,680 action positions and 139 state positions. These results measure data integrity and do not estimate policy performance.

## Camera observations

In **Prepare split**, enable semantic training labels and NumPy arrays. Expand **Camera inputs** to inspect each tensor shape. Choose **Include camera clips in the ZIP** to copy just the selected episodes. Each clip includes the complete episode, even when training rows are trimmed. Keep this off for sensitive clips or large datasets. The browser checks every selected camera digest before bundling and limits these copies to 80 MiB in total. A linked earlier grip in an omitted episode stays an audit reference. Its clip stays outside the export.

Extract the ZIP. With Python 3.10+, NumPy, FFmpeg and ffprobe on your path, run `python3 read_training.py . --rgb cameras`. This checks both partitions and samples one history per episode. Without embedded clips, replace `cameras` with the path to your prepared folder. Reference data can use `public/assets`, the extracted reviewer's `dist/assets` or the matching Kinetic-review.zip or Kinetic-web.zip directly. For the combined draft archive, try `python3 read_training.py ur5 --rgb ../Kinetic-review.zip --allow-draft`. Draft inspection always requires explicit consent.

```python
from read_training import CameraDataset

# A confirmed UR5 export with a populated train partition and copies of both views
ds = CameraDataset(".", "cameras", "train", views=["global", "wrist"])
batch = ds.batch(list(range(min(len(ds), 8))))
rgb, states = batch["rgb"], batch["state"]
observed = ~batch["state_is_pad"]
actions, loss = batch["action"], ~batch["action_is_pad"]
print(batch["views"], rgb.shape, states.shape, actions.shape)
```

With default settings the output is unsigned 8-bit RGB in `[batch, 2, views, 224, 224, 3]` order. Each view is a compressed, resized copy fitted into a square with black bars. Use `size=128` to resize or omit `views` to follow the manifest. Both state and RGB histories end at the anchor. An observation before the retained interval repeats the first retained sample and carries a padding flag. The first action target is at the anchor and later target frames never appear in the input history. For supervised grip analysis, `ds.grip_rows("return")` selects return anchors and `batch["grip_action_mask"]` restricts targets to the same grip. Do not feed grip membership, future actions, reviewer decisions or outcomes to a policy.

Use `observation_frame` with `camera_proxy` for local MP4s. Use `camera_frame` with `camera_original` to locate the same images in the source files. Both arrays preserve the original episode clock through a trim. In the SO-101 datasets, one original file can contain many episodes, so these indices can differ by thousands of frames. The reader only decodes checked local MP4s. It never fetches the original videos.

Keep the dataset object across batches. It validates the numeric split once and rechecks the camera bytes on each read. The first access checks every presentation timestamp against the 30 Hz clock. Each batch groups requests by episode, decodes each selected view once, and restores duplicates and sampler order. Group nearby rows for throughput. The reader limits one batch to 256 anchors and 96 MiB of RGB, and supports the prepared H.264 MP4 layout up to 64 MiB per clip. This CPU reader is intended for inspection and modest experiments. A checksum detects changes against a manifest you trust. It cannot authenticate a new dataset or its calibration.

## Audit camera history

Open [D1V1](http://127.0.0.1:4173/?station&set=d1v1&episode=1&labels). Choose **Prepare split**, include unreviewed episodes as a draft, then expand **Camera history**. The count covers all eligible rows in the split, independently of the review queue. Select a partition's example to open the last frame of its longest retained run. **Back to camera history** recomputes the result after a decision.

Changing **Frames per history** changes both the state and camera observations in the ZIP. A complete history has no padded observations. The count allows padded future actions, so it can differ from the number of complete action windows. Unchanged means the source image in a view stayed identical throughout that history. The overall total requires this in every view. With one frame there is no comparison.

| Frames per history | Complete histories in D1V1 | Unchanged in every view |
| --- | ---: | ---: |
| 2 | 21,113 | 11,923 |
| 4 | 21,015 | 3,670 |
| 8 | 20,819 | 0 |

This example uses the untrimmed draft. An eight-frame history can still contain repeats. It needs four times as much RGB memory as two frames at the same resolution and batch size. These counts measure image reuse. They do not predict policy performance or prove that a camera is faulty.

### Verify the exported observations

Download **Camera report JSON** and the ZIP with the same settings, including the camera copy option. Extract the ZIP, place `camera-history.json` beside the reader and run the following with NumPy. For a confirmed split omit `--allow-draft`.

```sh
python3 read_training.py . --check-history camera-history.json --allow-draft
python3 read_training.py . --camera-history --allow-draft
```

The first command compares the report with independently computed results. The second prints those results. The browser counts adjacent matches in each retained clip. Python validates the NumPy gather indices and compares the source runs at both ends of each complete history. The report binds to the exact manifest digest. Both use the prepared source repeat index. Neither command authenticates the original recording or decodes the viewing copies.

For the combined draft kit, run `python3 read_training.py d1v1 --check-history d1v1/camera-history.json --allow-draft`. Each dataset folder has its own report.

```python
from read_training import load_windows

a = load_windows("d1v1", "train", allow_draft=True)
rows = a["state_row"]
valid = ~a["state_is_pad"][..., None]
repeat = a["camera_is_repeat"][rows] & valid
origin = a["camera_first_frame"][rows]
```

The reader derives two arrays per retained row and view. The on-disk NPZ layout is unchanged. A repeat compares the original image with the immediately preceding frame of that episode. Its origin is the absolute source frame where the run began, which can precede a trim. The first frame of an episode never compares across cuts. `CameraDataset.batch` returns both arrays in batch, history and selected view order. It clears repeat flags on padding, whose origins still refer to the copied boundary sample. Use `state_is_pad` to ignore those positions. Keep action and grip masks separate. A repeated observation can accompany a valid command.

## Training by grip

In UR5 episode 14 the wrist labels and scene change support two separate actions. Kinetic proposes placing the blue cube for frames 42 through 124 and returning the red cylinder for frames 216 through 311. The motion between them still belongs to the full task. In the eight eligible recovery episodes the draft contains 2,997 rows. Of these, 916 fall inside proposed return grips, 460 inside placements of the other object, and 1,621 outside either kind of grip.

Each semantic split includes `training/grips.jsonl`. The associated annotation declares `grip_schema` as `kinetic.grips.v1`. A record joins the proposal by `episode_index` and the zero-based event `order`. Its `grip_index` is local to a partition, starting at zero in each. It carries the split, review state, object, color, verb, wrist frame and Clef response ID. A return also points to matching earlier wrist observations and the scene comparison. These links are for auditing. Earlier episodes can be omitted. The reader checks the sidecar against the selected clips, reviewed annotations and evidence.

The source command interval is `[close, open)`. The retained interval `[first, endExclusive)` intersects that interval with any trim. Fully removed grips have no targets. Frame numbers stay relative to the original episode. The reader checks retained UR5 boundaries and closed intervals against the original gripper action channel. SO-101 intervals are estimated from valleys in the gripper trace. Neither establishes physical contact. A confirmed label records an instruction decision and leaves the timing estimate unchanged.

Run `python3 read_training.py . --grips` on a station export with arrays. For a confirmed training set, the following gathers a batch and constructs a loss mask.

```python
import numpy as np
from read_training import load_grips

a = load_grips(".", "train")
rows = np.flatnonzero(a["grip_index"] >= 0)[:32]
states = a["state"][a["state_row"][rows]]
observed = ~a["state_is_pad"][rows]
actions = a["action"][a["action_row"][rows]]
keep = a["grip_action_mask"][rows]
labels = [a["grips"][i] for i in a["grip_index"][rows]]
```

A grip index of −1 means no active grip. Filter it out before indexing the list. Use `keep` for per-grip targets. A true entry means the target is inside the same retained grip as the anchor and is unpadded. Average loss over valid positions only. Use the ordinary action padding mask when training on the entire task. Boundaries, future observations, masks and proposed outcomes are supervision or evaluation data. Keep them out of inference inputs.

Across the three unreviewed drafts there are 163 intervals covering 14,619 rows and 12,174 complete 16-step chunks. Of those, 796 cover possible returns. The mask retains 214,344 target positions and excludes 19,560 positions past a grip boundary in 2,445 partial chunks. Counts describe overlapping windows. They do not measure task accuracy. The command forecast below uses the original windows without grip labels.

## Compare projects before combining splits

A single split keeps each source recording on one side. Two separate projects may have been split independently. Reusing a shorter batch in training could expose a recording already reserved for validation.

1. In **Open my data**, choose **Open a real UR5 pair → Inspect evidence → Use saved Sarvam predictions**. Save it as a project named **Independent cut**.
2. In the same browser and origin, open the full [UR5 training labels](http://127.0.0.1:4173/?station&set=ur5&episode=16&labels). Choose **Prepare split → Check project overlap**. Select **Independent cut**.
3. Preview unreviewed episodes in both splits. This leaves approvals and export settings unchanged. The unedited full draft puts episodes 15 and 16 in validation. The smaller draft places the same 429 + 316 rows in training. Select episode 16 to inspect the camera and gripper trace. **Back to overlap** reruns the check after a decision.
4. To keep the independent cut, use **Set aside matching recordings** in the full project. Saving a separate copy excludes the entire matching source group from export there. It keeps 13,137 train and 2,691 validation rows in the draft. Reopen the copy and repeat step 2 with the same settings to verify zero matches against the cut. Both originals are unchanged. The copy still contains the recording data, notes and flags. Exclusion only changes eligibility for export.

For your own data, save a prepared LeRobot project and compare a second recording project against it. The two selections use the open project's trim, label and review settings. If the other project lacks labels, its original tasks are used. When one side is empty there is no result to interpret. The check is optional and never merges exports or approves a label.

The comparison runs in a browser worker. A common camera proxy SHA-256 from the loaded manifests or an exact whole episode motion fingerprint links the two source groups, even through an omitted cut. A motion fingerprint hashes the sample rate, sorted action and state names, and the frame, time and corresponding numeric values for every sample. A missing value or ambiguous channel suppresses that motion match. Episode IDs, filenames, tasks and source names alone cannot join two projects.

- **At risk** counts each active row of the open project once if its group links to an active group on the opposite side. These rows take priority over same-partition matches.
- **Exact motion** counts just the union of common retained frame intervals in identical full traces. A shared camera or sibling can raise a warning without adding any exact motion rows.
- **Download overlap JSON** records the two manifest and review digests, scope, group IDs, intervals, fingerprints, counts and one strongest example per affected episode. The `kinetic.overlap.v1` report omits media, project names, tasks and review text. Treat even the fingerprints as potentially identifying. Check the review versions again after editing in another tab.

A match indicates shared data or a reason to inspect. Replayed signals and identical clips can belong to different physical runs. Partial copies, retimed signals, recompressed video and changed channel names can escape detection. The report cannot establish that a split is independent or that a manipulation succeeded.

## Check a previous split

1. Open the project or the same recording with the original label run. Choose **Prepare split → Check ZIP** and select one original ZIP from **Prepare split**. This works with reviewed and draft splits, original tasks, semantic labels and optional camera copies. Use a browser with local deflate decompression and workers enabled. The check accepts single archives up to 128 MiB. Repacked files, the combined training kit and ZIPs from a different exporter version can fail.
2. **Exact ZIP match** means the open recording, saved review and export settings reproduced every byte. A local worker reads two compressed JSON records capped at 8 MiB each. For earlier exports it also recognizes the exact 40,330-byte previous Python reader by its pinned SHA-256 digest. It regenerates tables, mappings, scripts and NumPy files where applicable. It checks any stored clips against the open recording’s camera hashes. The check runs entirely in memory. It never writes archive contents to disk, executes the scripts or imports review decisions. Camera references outside the ZIP are excluded from this check. File consistency cannot establish reviewer identity, task success or safe robot behavior.
3. Compare **In ZIP** with **Now**. The original settings stay fixed, including trimming and draft permission. A request to review the earlier pick can withdraw the related return. Select the affected row to open the source flag or its own evidence. **Back to check** recomputes the comparison from the active decisions. If a draft becomes a confirmation or the reverse, the number of rows can stay the same.
4. **Download check JSON** records the original ZIP, manifest and review SHA-256 digests, the active review digest, split counts and episode-level differences. The active digest corresponds to **Export review** at that moment. The report omits reviewer text, images and instructions. Keep it with both reviews and the original ZIP. It does not revoke copies already sent to another person.
5. To update the export, choose **Open reviewed settings** or **Open draft settings**. That action restores the original export options, including any camera copies. Check the train and validation counts and any pending proposals before choosing a download. If no rows qualify, go to **Plan reviews** to find the next available label.

## Plan reviews for a split

Open **Prepare split → Plan reviews** on a labelled project or example. Choose **Motion forecast** or, on UR5, **Grip study**. Set the history and action steps. The plan considers confirmed instructions across the entire dataset. The trim setting carries over from the export view. A draft switch, current episode filter or motion-only keep cannot count as a label confirmation.

Each suggested review opens the indicated wrist frame. Check the complete proposal and any related grip before confirming it, flagging it or excluding the episode. **Back to plan** recomputes the remaining gaps. **View confirmed split** turns on semantic labels and NumPy arrays and leaves drafts out. The plan never writes decisions or changes the recording partition. A saved project retains decisions across reloads. Window settings apply to the current session.

For example, [UR5 episode 16](http://127.0.0.1:4173/?station&set=ur5&episode=16&labels) belongs to a validation recording. If that is the only confirmed instruction, all 316 rows belong to validation. At two history frames and 16 action steps, the grip study suggests inspecting train episodes 14 and 18. Both contain a placement and a return. Their return images are at F234 and F267. If both full proposals pass review, the split has 1,045 rows and three recordings. The exact instruction in episode 16 is still missing from train. The instruction lookup is separate from the window requirements.

### How coverage is counted

- The planner uses the same recording assignment, exclusions, evidence gate and linked holds as the export. A recording contributes once per requirement, even if several episodes came from it. When recording IDs are missing, counts use episode IDs. Check for shared runs in the source before interpreting metrics.
- At the longest forecast offset, an anchor needs all requested history, a previous real command in the same episode and a complete future target. For the study, the entire action window must fit inside one grip. History may start before that grip. Grip counts in the export also include chunks with a padded observation or no previous command. Those chunks cannot supply a forecast.
- A forecast needs at least one usable group per partition. The study asks for two training groups each for returns and placements, plus a validation return. This keeps an example of each verb available when a training recording is left out. This is a conservative coverage check. Fitting may still fail if a target channel is constant.
- For each recording the planner finds a shortest set of eligible episodes per combination of requirements. It combines those choices across recordings, capping each count at its requirement. The study has at most 18 count combinations. Ties follow source order. If coverage is impossible, the plan shows the reachable counts and the gaps that remain. Forecast errors and model scores never rank candidates.

These checks help build an offline diagnostic. Keep a separate untouched evaluation set for claims about generalization. Neither eligibility nor a successful model fit establishes a physical grasp or policy improvement.

## Score your current split in the browser

1. Open a labelled UR5 or SO-101 project and select **Prepare split**. Choose trimming, history, action steps and whether to copy camera clips in **Export ZIP**. The camera option changes the export manifest. The forecast itself never uses images.
2. Open **Forecast**. It uses confirmed proposals by default. If just one partition has usable examples, choose **Find eligible reviews**. To explore pending labels explicitly, enable the draft option. Excluded, flagged, unsupported and held proposals stay out.
3. Choose **Run forecast**. A worker on this device fits one model for each available offset among 1, 8 and the last step in the window. Compare error against holding the previous command. Expand the recording breakdown to check whether a difference is concentrated in one run. Episode IDs stand in when source recording IDs are missing.
4. Open **Largest miss**. Inspect the input frame, jump to the target and replay the motion. The highlight is the window with the highest mean normalized error across channels. The displayed channel contributed the largest error in that window. A miss can reflect an abrupt but valid movement. Review the evidence before changing a decision.
5. Use **Back to forecast** to select another offset. Changes to review decisions, the data or split settings invalidate the fit. The current fit is kept in memory. Save **Report JSON** and its matching **Download split ZIP** or **Download draft ZIP** before leaving.

To check an earlier result, run the same selection and choose **Verify the forecast → Check report**. This compares the manifest hash, metadata, all scores, window counts, groups and highlighted frames. Only measurements admit a tolerance of 0.000001. The incoming report cannot change the selection or any review. The JSON contains recording and model run identifiers, episode IDs and command values. Treat it as project data.

For an independent check, extract the ZIP and place `kinetic-forecast.json` beside `forecast.py`. From that folder, with NumPy available, run the command for the matching review status.

```sh
# Confirmed split
python3 forecast.py . --check kinetic-forecast.json
# Draft split, only after explicitly choosing to inspect pending data
python3 forecast.py . --allow-draft --check kinetic-forecast.json
```

The browser reads the same numeric rows and episode boundaries as the export. It rounds state and action channels to the float32 precision of the training arrays, then uses float64 for fitting. The worker uses a Cholesky solve with the same regularization, no lagged observation from a sibling and no access to future observations as input. The Python check reconstructs examples from the downloaded NumPy arrays. The manifest hash links a report to a split configuration and its recorded provenance. This diagnostic does not establish recording authenticity or robot success.

## Prepare your first split

Select **Prepare split** in a recorded project. When no episodes qualify yet, **Draft preview** shows what the draft would contain with the current trim and label settings. The download remains disabled until a reviewed episode qualifies or you choose the draft. The train, validation and omission counts cover the whole dataset, including episodes outside the current queue filter. The last number counts selected rows after trimming.

- **Review an episode** opens the current eligible example or a suggested one. If one partition is empty, Kinetic looks there first. For a recovery it opens the return grip, even if the first grip was a placement. **Back to split** keeps your settings and updates the counts. With one source recording, all its segments stay together in train. Prepare another independent recording for validation.
- **Inspect omissions** by opening the explanation below the counts. Choose an episode to see its full row count and reason. On the recorded UR5 draft, episode 20 has unsupported return wording. **Open evidence** takes you to wrist frame 153. For a recovery blocked by a flag, open the disputed earlier grip. Inspecting a hold leaves it in place.
- **Choose a draft** with **Compare draft grips**, **Use draft** or the draft checkbox. Comparing opens the measurement tool and selects pending episodes for this split. Return to the split and clear **Include unreviewed episodes as a draft** for a reviewed export. Keeping motion alone still requires separate confirmation of a proposed instruction, including in draft mode.
- **Download** after checking the file summary. Scroll down to adjust NumPy windows, include available camera clips, review missing tasks or inspect the source checks. The ZIP includes review notes. Inspect those before sharing.

On a fresh UR5 project, 40 eligible pending episodes yield 16,573 semantic rows. As a smaller example, checking and confirming just episodes 16 and 14 produces 655 rows in two recordings, with 16 in validation. This checks the export workflow. Evaluating a trained policy requires a larger independent sample.

## Compare grip paths

Two grips in one episode can teach different tasks. In the recorded UR5 draft, the closest training path to episode 16’s blue return belongs to a red placement in episode 18. Looking only at the episode instruction would group that placement with the blue return later in episode 18.

1. Open a labelled dataset. Choose **Prepare split → Forecast**. Use confirmed labels, or explicitly choose **Include unreviewed episodes as a draft** for the recorded example. Select **Compare grip paths**. This works without running the forecast. You can also select **Compare grip paths** under **Export ZIP** with NumPy arrays disabled.
2. Choose a validation grip with the dropdown or arrow buttons. The initial order prioritizes tasks with the fewest training sources, then returns and disagreements. When available, select the different-task or missing-support count to filter the list. **Show all grips** clears the filter.
3. Switch between **Closest path** and **Same task**. The first uses measured motion only. The second restricts the search to the same verb, colour and object from the exported grip targets. Kinetic derives these targets from the Sarvam wrist and scene observations and the sustained-grip rules. One training recording can supply several examples. The displayed support count gives that recording one vote per task.
4. **Clef frames** opens the two wrist samples used for labelling. These samples may occur at different fractions of the movement. **Align paths** starts at the halfway point. Drag the slider to compare equal fractions of each grip or choose another measured channel. The plot interpolates measurements. Each camera shows the nearest retained source frame. **Show scene** uses the external camera when available. Each **Inspect** action opens the selected frame, view and recording in the review station.
5. If a task has no matching training example, Kinetic can point to an eligible, unreviewed training grip. Inspect its complete proposal before deciding. **Back to grip comparison** rebuilds the list. A flag on earlier wrist evidence can remove an entire dependent return. Nothing is approved or moved between partitions by this diagnostic.

On the full untrimmed UR5 draft, 8 of 13 validation grips have a different task from the closest of 51 training grips. For episode 16 the validation wrist frame is 155. The nearest path comes from episode 18, grip 1 at wrist frame 80, with a root mean square separation of 0.030836 in logged XYZ units. The only same-task training recording also contains grip 2 at wrist frame 267, with a separation of 0.062701. The two SO-101 collections have a single task each. All 10 validation grips in each collection agree with their closest path by construction.

### Distance and scope

Each interval uses retained frames from the first included sample through the last, excluding the opening boundary. At 33 evenly spaced fractions, linearly interpolate the original measured states from the CSV. UR5 uses the square root of the mean squared Euclidean separation in the three measured tool coordinates. SO-101 uses the square root of the mean squared difference across all fractions and five measured arm joints. Gripper, commanded action and orientation channels do not enter the distance. The SO-101 intervals are estimates. Exact ties follow grip order in the export.

Distances use the source units. Keep comparisons within one dataset and camera setup. This diagnostic ignores duration and scene geometry. It cannot establish physical grasp success, trajectory quality or label accuracy. Missing source IDs limit grouping to the supplied episode IDs. Nearby paths may still come from related recordings. The study uses the current export selection, independent of any temporary wrist cutoff experiment.

### Reproduce a grip comparison

Download **Grip match JSON** and the matching semantic ZIP. The report covers every validation grip, including results hidden by a filter. It includes IDs for the run, manifest and wrist evidence, frame ranges, support counts and both closest matches. It omits footage, paths and review notes.

Extract the split. **Verify with Python** provides `grip_match.py`. Place it and `kinetic-grip-match.json` beside the trusted `read_training.py` and run the following with Python 3.10 or later. Add `--allow-draft` only for an unreviewed split.

```sh
python3 grip_match.py . --check kinetic-grip-match.json
```

The checker validates the CSVs and label evidence through the matching reader and recomputes all neighbours and task support. Distances allow relative or absolute differences up to 1e-10. The result establishes agreement with the supplied files. For local imports, check the underlying recording separately with the source verification command.

## Test a stricter wrist score

A high Sarvam Clef score indicates a strong preference for a colour in one wrist crop. Treat it as a reason to inspect the frame. It cannot establish contact, task success or the value of a recording for training.

1. Open **Prepare split → Forecast** for your labelled project. Select draft mode only if you want to include unreviewed proposals. **Test a stricter wrist score** appears when the split contains eligible labelled rows. You can inspect affected episodes even before both partitions are ready.
2. Choose a minimum from 0.85 to 0.99. Each episode uses the lowest chosen-colour score from its wrist events. A return also depends on each matching earlier sustained grip in the same recording. Scene scores, language scores and other colours do not enter the minimum. A score equal to the threshold passes. The evidence covers the full annotation even if you trimmed stationary edges.
3. Open either inspection list and select an episode. For a return, the weakest frame may belong to an earlier episode whose rows are outside the split. Check that exact camera and frame, then choose **Back to forecast**. Any review edit invalidates the previous result.
4. Choose **Compare forecasts**. The worker excludes whole below-minimum training episodes from the second fit. All validation examples keep their original groups, anchors and targets. Both errors use the same per-command population standard deviations from the original training targets. The stricter ridge model fits its own feature scaling, intercept and coefficients using only retained training windows. Neither model uses Clef scores as input.
5. Select an offset and expand **By recording**. Negative percentage change means lower normalized mean absolute error. Groups receive equal weight. Missing source IDs limit the comparison to the available grouping. Empty training selections or constant targets cannot support a comparison. Reviews, approvals and the training ZIP stay unchanged.

Results on the three recorded drafts at +8 frames, with two history frames, 16 action steps, full episodes and a 0.95 minimum, are shown below. Both fits use exactly the listed validation windows.

| Collection | Removed train rows | Train windows before → after | Validation windows | Mean error before → after | Relative change |
| --- | ---: | ---: | ---: | ---: | ---: |
| UR5 | 2,106 | 12,849 → 10,788 | 3,364 | 0.1225909 → 0.1233554 | +0.624% |
| SO-101 red | 0 | 15,090 → 15,090 | 3,638 | 0.1920455 → 0.1920455 | 0% |
| SO-101 D1V1 | 3,353 | 16,393 → 13,112 | 4,328 | 0.0880269 → 0.0881599 | +0.151% |

For UR5 the second fit omits training episodes 12, 40, 41, 45 and 46. Episode 41 has a red wrist score of 0.80411 at frame 304. Episode 46 relies on episode 45 at frame 394. Validation episodes 34 and 35 both depend on episode 34 at frame 141. They remain in both evaluations. Five of six validation recordings have higher error at this offset. This small diagnostic cannot establish a general cutoff or predict a robot’s success. Reserve untouched recordings for a final policy evaluation.

Choose **Comparison JSON** for the separate report. It includes the manifest hash, run identifier, affected frames and scores, omitted training IDs and every group error. It excludes review notes and media. The ordinary **Report JSON** still describes the original split.

For an independent check, extract the matching ZIP, then download `wrist_study.py` under **Verify the comparison with NumPy**. Put that script and `kinetic-wrist-study.json` beside the trusted `forecast.py` and `read_training.py`. Run from that directory with Python 3.10+ and NumPy installed. Add `--allow-draft` only for a draft.

```sh
python3 wrist_study.py . --check kinetic-wrist-study.json
```

The checker reconstructs the selection from the verified annotations, including prior grips, and refits both models. It checks counts, source frames, manifest identity and scores at every offset. Numeric fit comparisons allow an absolute tolerance of 0.000001. Use the matching extraction and trusted scripts. A match establishes reproducibility against the supplied data, without authenticating its origin.

## Test the export on a held-out command

After extracting the combined drafts, install NumPy and run the following in the extracted folder.

```sh
python3 forecast.py . --allow-draft --check forecast.json
python3 forecast.py ur5 --allow-draft --output ur5-results.json
```

The first command refits nine models from scratch and checks each group, score and largest error against the shipped results. The second writes one dataset’s results to a new file. For your own station ZIP with arrays, run `python3 forecast.py .` in its extracted directory. It needs examples in both partitions, at least two action steps and movement on all scored channels in train. Only use `--allow-draft` if intentionally inspecting pending labels.

For each dataset, the script reads both partitions through the same validator as the reader. For each offset k it keeps anchors with complete state history, a real command at t−1 in the same episode and an unpadded command at t+k. The default history is two states through t. Inputs also include the change between those states. A separate ridge regression predicts the change in command since t−1, with feature normalization fitted on train, an unpenalized intercept and a penalty of 0.01 per window. Hold repeats the command at t−1. No future states, labels, image pixels or task IDs enter either forecast. Source synchronization may differ across collections.

The default 16 actions cover offsets 0 through 15. We compare offsets 1, 8 and 15. Shorter exports skip unavailable offsets and each export also tests its last step. UR5 targets are XYZ translation. SO-101 targets are five arm joints. Both omit gripper targets. For each channel, divide absolute error by the training target standard deviation. Average over channels and valid windows within each validation group, then weight groups equally. UR5 has recording IDs. The two SO-101 sets have only episode IDs, so related recordings could occur on both sides.

At 15 frames or 500 ms, 43,555 training windows and 11,134 held-out windows remained across the three separate models.

| Dataset | Validation windows | Hold | Ridge | Error change | Groups with lower error |
| --- | ---: | ---: | ---: | ---: | ---: |
| UR5 | 3,308 | 0.3167 | 0.2116 | −33.2% | 6 of 6 |
| SO-101 red | 3,568 | 0.3130 | 0.3172 | +1.4% | 4 of 10 |
| SO-101 blue | 4,258 | 0.2057 | 0.1624 | −21.1% | 10 of 10 |

On the landing page, choose **See training check** and **Largest miss**. The link opens the window with the highest mean normalized absolute error and selects the channel with the largest miss there. Input, target and replay controls return to the original camera and channel. The inspector values are in original command units. A forecasting error alone gives no reason to exclude a recording.

This is an offline diagnostic using unreviewed proposals selected after inspecting entire episodes. Overlapping windows are correlated. The comparison tests the exported signals and the evaluation pipeline. It cannot establish a benefit from Sarvam labels, task completion or control performance.

## Compare five training selections

Open **Training data selection** at [the local station](http://127.0.0.1:4173/#grip-study). Pick a training subset and a prediction horizon, then open the recording list. A link takes you to the exact wrist image behind the return, including the second grip in a mixed episode.

From the extracted combined drafts, use NumPy and run

```sh
python3 forecast.py . --grip-study --allow-draft --check grip-study.json
```

From a new confirmed UR5 export containing NumPy arrays, run `python3 forecast.py . --grip-study --output selection.json`. The reader verifies the grip sidecar, retained commands, masks, grouping and review state. Drafts require explicit consent. The exported JSON includes the inference run, source revision and five input fingerprints. A new split should generate its own results. In the source edition, regenerate the saved report from the freshly extracted drafts with `python3 scripts/semantic/forecast.py PATH --allow-draft --grip-study`. Packaging skips a stale report if the input fingerprints differ.

We changed the training examples and kept the ridge estimator, inputs and evaluation cases fixed. The largest offset is 15 frames (500 ms) in this export. A grip window requires both the anchor and the predicted command inside one retained grip. Whole recovery episodes include movement before and after each grip, as well as any placements. Placements alone serve as a control. No grip, task, image, future state or outcome label enters the predictor.

| Training windows used | Count | Validation returns | Train folds, returns | All validation motion |
| --- | ---: | ---: | ---: | ---: |
| All valid windows | 12,625 | 0.2354 | 0.2045 | 0.2116 |
| Entire recovery episodes | 2,274 | 0.2363 | 0.2290 | 0.2351 |
| All grips | 5,127 | 0.2257 | 0.1814 | 0.3399 |
| Placement grips | 4,549 | 0.2333 | 0.1831 | 0.3492 |
| Return grips | 578 | 0.2195 | 0.2504 | 0.3698 |

Each cell is mean absolute XYZ command error. Lower is better. Each axis uses the standard deviation of that target in the full fitting set, fixed across the five models in the comparison. The feature scaling and weights for each fit come from the selected training windows. We average errors across axes and valid windows within a recording, then give each recording equal weight.

- **Validation returns** covers 218 overlapping windows from just two recording groups, episodes 16 and 35. The return-only fit reduced error by 6.7% against the full fit on these examples.
- **Train folds** checks sensitivity to which recordings were available. Each of six folds removes one entire recording with a return, including the earlier segment, and refits all five models. The two validation examples never participate. The return-only fit did worse on all six folds, with 22.5% higher mean error.
- **All validation motion** covers 3,308 valid windows across six recordings. Restricting training to returns increased error by 74.8%. Even the all-grip fit, which lowered return error in both checks, increased full-motion error by 60.6%.

Keep the full recordings available. Only one training return is blue and five are red. More diverse, reviewed returns are needed before drawing a conclusion about generalization. Sarvam's proposed labels select the cases. These motion forecasts cannot establish causal gains from relabelling or a change in robot success.

For custom exports use at least two training recordings with usable returns, at least one validation return and enough variation to fit every subset after each exclusion. Include placements from separate training sources. If a horizon leaves too few windows, shorten the action horizon in **Prepare split**. The study requires a UR5 split. The original motion forecast supports all three datasets.

## Reproduce in the source edition

Use Node 22.13 or newer and run `npm ci` in the source directory. Install FFmpeg for crop extraction. The portable station includes the saved results, the offline reader and the field converter. Fresh inference requires the source edition.

- `npm run bench:mining -- --replay` computes the local pixel baselines and rescoring from archived replies and published controls without a key. It compares the full result to the saved report. Different FFmpeg versions can produce slightly different JPEGs.
- `npm run export:labels` writes `.runtime/robotics/Kinetic-training-drafts.zip` and the benchmark JSON. Extract the archive and run `python3 read_training.py ur5 --allow-draft` in it. Use `so101` or `d1v1` for the other partitions. Omit the draft flag for confirmed exports. The reader checks every row for unchanged numeric data, timestamps, task references and partition consistency.
- `npm run mine` uses the local request cache only. A clean installation has no private cache. To run live, configure SARVAM_API_KEY in a private .env, then run `npm run mine -- --use-credits` and `npm run bench:mining` before building. This updates src/mined.json and src/mining-bench.json. Repeat model responses can vary. Keep an earlier copy for comparison. Cached inputs do not incur new calls. The local reservation ledger in .runtime/semantic has a separate ₹9 limit for this workflow. It estimates costs and can include failed reservations. It cannot guarantee the provider bill.

## Check when the model image was taken

Use [Grip timing](field.md#grip-timing) to compare the exact source frame selected for a wrist crop with the observed gripper motion. In the UR5 set, 65 of 77 measurable intervals show the object before the midpoint of the measured excursion. The fingers may hide the object later. Check the surrounding frames before confirming a label. This comparison preserves the saved model input and makes no inference request.

## Label a prepared folder

Choose **Open my data → Open LeRobot folder**. For your own raw LeRobot snapshot, [prepare it in the full local station](field.md#prepare-on-this-computer) and choose **Open in review**. Keep a copy of the prepared ZIP for independent verification or offline labelling. For an example, **Open a real UR5 pair** loads two complete recorded segments without labels. **Download example folder** supplies the same field manifest, 745 rows and four camera files in a ZIP. Extract it before selecting the folder.

Choose **Inspect evidence**. Check the image taken during each grip. Step through the scene comparisons, including the last and first frames across a cut. **Open frame** goes directly to that frame in the original camera. The gripper timing comes from the action trace. Check occlusion and the visibility of the jaws before using the crops.

- **Use saved Sarvam predictions** is available for supported reference revisions. Kinetic checks camera hashes, source offsets, task, grouping, every action and state value, and timing. It can match a complete source pair even if its episode IDs or channel order changed. The saved run used FFmpeg crops. Browser JPEGs can differ slightly. No new request, credit or performance claim is implied.
- **Attach label file** validates an existing `kinetic-labels.json` against this exact manifest, recording layout, grip intervals, camera comparison frames and review rules. It cannot verify who generated a third-party file. Only load data you trust.
- **Download labels** saves the resulting file beside your downloads. Place it beside the field manifest for future imports. Notes and motion decisions carry over, and each proposed instruction still needs review. Choose **Save project** to keep a labelled copy. A previously saved motion-only project remains separate.

For a [batch of complete recordings](field.md#choose-complete-recordings), the proposals and neighbor list belong to that batch. A single recording can contain a pick and its recovery. Cross-recording neighbors are impossible in that case, so the labeler skips the embedding request. With multiple independent recordings, a change in batch composition can require different cached embedding requests. An exact saved response is still required at each attempted step in cache-only mode. A full-folder label file cannot be attached to a smaller batch.

### Checking a local source

With [a private recording](field.md#private-recording), the project, review and exported manifest identify the source by SHA-256. They make no public repository claim. Kinetic offers the bundled prediction shortcut only for a matching reference revision. For unpublished data, inspect the evidence and use the station cache, a matching sidecar or an explicitly authorized inference job.

Extract the split and run from that directory. The prepared folder in this example sits beside the extracted directory.

```sh
python3 read_training.py . --verify-source ../prepared
```

The reader compares the prepared manifest checksum with the split and its review, checks the source record, camera files of retained episodes and the original numeric rows in both root CSVs. This check also works on a motion split. For semantic training, run the normal reader checks for labels, masks and arrays separately. For example, use `python3 read_training.py . --grips` if the export contains NumPy arrays. Add `--allow-draft` only to inspect unconfirmed examples. The local source check does not confer review approval.

To compare the prepared folder to the raw snapshot, run the converter with `--verify` as described in the field guide. A successful consistency check does not authenticate authorship or prove that the robot completed the task.

### Private station jobs

Only the full source station can process selected crops directly. The public website and portable reviewer have no mining service. The station runs on loopback. Use it only on a trusted computer. Anyone with access to that station can use its configured account.

1. Inspect the images in **Camera evidence**. The browser verifies the local camera bytes and the presentation timestamp of each image. The station receives the manifest including telemetry and the selected JPEGs only when you start a job. The videos stay in the browser. The station recalculates the expected camera, frame and event list and rejects mismatches. It relies on the browser to supply the corresponding pixels.
2. Choose **Use station cache only** to try the exact request cache without calling Sarvam. A clean checkout has no private provider cache. Different JPEG encoders and embedding batches can cause cache misses.
3. For new requests, configure `SARVAM_API_KEY` on the private station and restart it. Expand **Generate new labels with Sarvam**. Check every selected image and task, enter a rupee estimate limit, and approve both sharing and spending before starting. The provider receives the selected images, source task text, derived observations and proposed instructions. The station retains response data and usage locally in `.runtime/semantic`. Treat this directory as private.
4. One job runs at a time across the station and CLI. The station enforces the smaller of your job estimate allowance and the remaining cumulative ₹9 local semantic estimate. Estimates use the existing CLI assumptions and may differ from charges. Failed calls and retries can reserve allowance. Closing the panel allows an active job to continue. **Stop job** cancels remaining work. Previous requests and charges cannot be reversed.
5. Return to the same folder in the same tab to reconnect. Jobs have a 20-minute running limit. A result remains available for about 20 minutes after completion or until a server restart. Only complete validated results can be attached. Download a copy or choose **Review proposals** and save a project. A failed job leaves motion decisions untouched.

A station job accepts up to 100 episodes, 192 images and 24 MiB of combined JSON. Keep both parts of every recording together when splitting a larger input. Use a browser with video frame callbacks or use the desktop labeler for unsupported playback. Replaying a stored response is independent of the optional live provider workflow.

## Bring a compatible recording

For the standalone workflow, choose **Open my data → Generate labels with Sarvam** on the public site. The [desktop labeler](../scripts/semantic/labeler-guide.md) uses the same folder checks, crop selection, inference clients, review gates and export format. An offline preview lists the exact selected images and tasks. The web host never receives the visitor’s key.

Prepare a local folder using [the field converter](field.md). In the source edition, inspect the folder offline before running any models.

```sh
npm run --silent mine -- --folder /path/to/prepared --check
```

This reads and verifies the manifest, camera files and any existing label file. It makes no API calls and writes nothing to the input folder. It reports the resolved camera roles, zero-based gripper channels, complete grips, paired cuts and continuous comparison count. Use **Open LeRobot folder** in either edition to see the compatibility check on a folder without labels. Other supported logs can still use Motion audit.

### Supported 30 Hz recordings

Use the calibrated tabletop framing, joint units and gripper convention for the matching profile. Confirm that each camera actually points where the source metadata says it does. A file digest and a matching column name cannot verify the physical setup.

- **UR5** uses robot type `ur5` with `global` and `wrist` cameras. The action names are `target_x, target_y, target_z, target_rx, target_ry, target_rz, gripper`. The state names are `robot_x, robot_y, robot_z, robot_rx, robot_ry, robot_rz, q1, q2, q3, q4, q5, q6, gripper`. Rotations use radians and rotation vectors. The gripper command is 0 for close and 1 for open. The source task is “Put the red cylinder and the blue cube into the storage box. Leave all other objects outside the box.”
- **SO-101** uses `so101_follower`, `so_follower` or `so101` with a `handeye` or `wrist` camera and an optional `fixed` camera. Both action and state use `shoulder_pan.pos, shoulder_lift.pos, elbow_flex.pos, wrist_flex.pos, wrist_roll.pos, gripper.pos`. The gripper is analog. The supported single-cube instructions are “Pick up the cube and place it in the box.”, “Place the blue cube in the box” and “Place the red cube in the box”.

The order of camera, action and state channels may differ. Each name must be unique in its list. Keep each numeric channel and its declared name together. The source video feature must agree with the camera role. Exports preserve the supplied order. Use one task per segment and unique nonnegative 32-bit episode IDs. Gaps in episode IDs are fine. Frame numbers within each episode must still start at zero and be contiguous.

UR5 recovery mining compares only a tagged `pre` and `post` pair from the same source recording. Either may have the lower ID. A lone segment tagged as half of a pair needs its sibling. Unpaired continuous recordings can use `full` or omit the segment tag. A missing source ID supplies no evidence of an intervention.

### Generate and open labels

Run `npm run mine -- --folder /path/to/prepared` for a cache-only run. For live work on authorized recordings, append `--use-credits --send-crops`. This sends selected wrist images, tabletop crops, task text, derived observations and proposals to Sarvam. A crop could include people or sensitive objects. Inspect the framing and obtain permission before sending. The CLI checks all media hashes and the supported profile before requests. It writes kinetic-labels.json alongside the manifest without overwriting an existing result. Open that folder in the station, then select Training labels. The importer verifies checksums, episode order, gripper windows, peer references and automated flags. Checksums detect changes but cannot establish authorship. Treat all imported labels as untrusted proposals.

## What was measured

1. Motion analysis detects closed gripper intervals. On UR5 it uses falling and rising binary edges and samples 18 frames after closing, bounded by the interval. On SO-101 it finds the strongest sustained dip between local peaks, scaled to that episode, and samples 11 frames after onset. A short command or visible object does not establish a grasp.
2. [Clef](https://docs.sarvam.ai/api/token-factory/models/clef) classifies wrist crops. Selected frames were visually reference-coded by the assistant with task context before scoring. No independent human adjudication took place. The color rule counts thresholded red and blue pixels in a central region. The two SO-101 sources each show a single target color. One unclear response counts against Clef.
3. For a known UR5 cut the global camera is compared immediately before and after. For continuous controls two images are 25 frames apart between grips. Clef sees crops and a description of the objects, without publisher intervention categories. The publisher tags score this comparison. This preselected design tests visible displacement as a proxy for intervention. It does not evaluate searching an unsegmented video or prove how the object moved.
4. A recovery candidate requires that the prior segment handled an object, the comparison suggests it moved, and the current segment handles it again. Sarvam 105B generates an imperative. 105B Conversations retries invalid wording or structure. Kinetic attaches the exact source constraint and checks the target sequence independently. [Prism](https://docs.sarvam.ai/api/token-factory/models/sarvam-prism) checks agreement with predicted wrist colors and the box goal. [EmbeddingGemma 2](https://docs.sarvam.ai/api/token-factory/models/embeddinggemma-2) retrieves nearby task descriptions by cosine similarity, excluding a shared source where known. It retrieves text, without measuring movement similarity.

| Dataset | Episodes | Wrist matches with Clef | Pixel rule | Eligible for review |
|---|---:|---:|---:|---:|
| UR5 | 53 | 78 / 78 | 75 / 78 | 40 |
| SO-101 red | 50 | 50 / 50 | 50 / 50 | 50 |
| SO-101 blue | 50 | 49 / 50 | 50 / 50 | 49 |

| UR5 displacement check | Tagged cuts flagged | Continuous controls flagged |
|---|---:|---:|
| More than two sustained grip intervals | 9 / 19 | 0 / 15 |
| Color centroid moved over 24 pixels | 14 / 19 | 3 / 15 |
| Clef | 17 / 19 | 2 / 15 |

There were 147 proposals and 139 cleared all automated checks. Five clips had no sustained pick. One had an ambiguous wrist view. Two scene changes remained unresolved. One had a brief pulse. Five more proposed returning an object without a matching earlier grip. The ordered color sequence matched the reference in 147 of 148 episodes with sustained intervals. This does not measure the full meaning of an instruction. Prism accepted one color-swapped control. Repeated inputs were cached, so the 147 swaps represent just 15 distinct control inputs. No one has certified the pending labels. There is no policy success measurement, physical deployment or safety claim.

The recorded batch used 267 distinct calls across five models via Sarvam Token Factory. The [listed rates](https://docs.sarvam.ai/api/getting-started/pricing) and recorded token counts give an estimated ₹1.42 for this batch including controls. The report records request counts, token use and observed median latencies. The estimate excludes earlier experiments and failed reservations. See [attribution and source revisions](field.md).
