# Visual evidence audit

The review screen runs this check locally, after a take has been saved. Kinetic asks whether a fresh reading of the archived pictures supports the recorded motion trace. Processing uses the browser’s canvas and does not call a paid service.

## How to use it

1. Open **Review**, choose a take and scroll to **Visual evidence audit**.
2. Read the stored decision beside the fresh replay decision. Select a finding to jump to its first affected frame. Drag the slider to inspect neighboring frames.
3. Compare the dark measured outline with the dashed yellow recorded outline. Color fill is the fraction of the original rectangle occupied by the expected color. A weak signal can mean occlusion, compression damage, a changed camera view or incorrect color segmentation.
4. Inspect the stress tests. If a lower sampling rate changes the outcome, keep the operator in view for longer at the beginning and end. A lighting discrepancy calls for more even illumination and a new take.
5. Export the audit if a reviewer needs a record. The JSON contains the take ID, event timing, measured boxes, reasons and probe results. It excludes instruction text, audio and images. Keep the linked take for visual review.

### Reviewer policy

| Report | Operator action |
|---|---|
| Trace reproduced | The pixels support the stored result within tolerance. A human still checks the task and clip. A reproduced violation remains a violation. |
| Inspect evidence | Check the flagged frames. A reviewer must enter a note before approving an otherwise eligible transfer. |
| Evidence mismatch | Hold the take. Retrieve the original recording, check clock and geometry, or collect a replacement. |
| Unable to verify | The check could not read the evidence. Approval stays disabled. |

A fresh audit starts on mount and when the take changes. The callback receives null until a report is available. Match the report ID to the open take before using a result. Discard stale results when navigating away. The audit does not rewrite the recorded decision.

## How the check works

- For a stored camera, video or synthetic MP4 run, decode each 640 × 360 JPEG. The station saves rectified pictures when perspective calibration is enabled. Running calibration twice would misalign the comparison. For a rendered fixture, regenerate the 320 × 180 image at each recorded timestamp with the original scene and task. Fixture checks exercise the pipeline on regenerated data and offer no independent evidence of a physical scene.
- Start the color tracker from pixels. Recompute the motion decision on the original timestamp sequence. Also measure normalized channel dominance directly inside the stored boxes. The original boxes never seed the new tracker.
- For each jointly visible observation compute √((Δx/w)² + (Δy/h)²) in units of the recorded width and height. P95 uses nearest rank over these observations. Missing observations are counted separately. A conflict is a visibility disagreement, displacement above 0.2, area ratio outside 0.58–1.72 or dominant color filling under 20% of the box.
- A changed decision or substantial geometric conflict yields **Evidence mismatch**. A substantial conflict means at least two consecutive conflicting frames, more than 10% of frames in conflict or one displacement larger than 0.6. An isolated minor conflict or a shift in decision time over 200 ms requests inspection.
- Missing blocks, clock gaps over the current engine limit and long identical-pixel runs request inspection. Bit-identical images for at least a second or for the dwell period near the decision may indicate frozen input. Real stationary scenes can repeat, especially in video with compression. Generated fixtures deliberately repeat still poses and skip this warning.
- Rerun the same temporal policy under 80% RGB intensity and a warm cast with multipliers 1.07, 1.00, 0.91. Two more checks retain alternating frames and preserve endpoints. The probes keep original timestamps. They can expose sensitivity to missing evidence, clock limits and short dwell times. Agreement counts refer to the decoded decision. A review result counts as an abstention even if all probes agree with it.

The thresholds are engineering defaults. They need validation against a real station before deployment. Agreement is a reproducibility check. The two passes share detector and policy code, so shared errors remain possible. A checksum can catch accidental file corruption. It cannot authenticate a recording or detect coordinated edits to frames and metadata. This audit has no information about depth, contact, grip force or unseen movement between samples.

## Reproduce

From the project root run `npm ci` and `npx --no-install tsx --test tests/forensics.test.ts`. The suite uses deterministic rendered motion and an actual JPEG encode/decode cycle. It includes a clean trace paired with a detour image sequence, a shifted box, a repeated stream, omitted samples, ablation, invalid images and cancellation. No camera, key or external recordings are needed.

## Background registration

A moved camera or a slipping mat can invalidate the assumed landing zones even when every stored box is accurate. The **Mat alignment** check measures translations relative to the first archived frame. It uses no color labels, task, recorded boxes or later position updates as inputs. It operates in rectified image coordinates when calibration is active.

1. Convert to grayscale at 320 × 180. The 640 × 360 capture format is averaged over 2 × 2 regions before matching. Choose up to 40 points on a spatial grid using the smaller eigenvalue of a local gradient matrix. Reject weak corners and patches with low contrast.
2. Search ±10 working pixels on each axis with 11 × 11 zero-mean normalized cross-correlation patches. Keep peaks of at least 0.80. Discard ambiguous matches if another peak outside a two-pixel radius is within 0.07 of the best score.
3. Find the strongest group of displacement votes within √2 working pixels of a candidate. Require four agreeing points, at least 60% of matches, at least three quadrants and a span of 28% of image width and 25% of height. Report the median per axis in 640 × 360 coordinates. Rightward and downward shifts are positive.
4. Inspect the **Mat alignment** strip below the frame. A gray bar indicates an unmeasured comparison, including the reference. Orange indicates displacement of at least 8 px. Choose **Peak** to jump to the largest measured displacement. Sweep the divider across a bin corner to compare its location in the first and selected frames. The playback slider selects the comparison frame independently.

| State | Evidence | Review action |
|---|---|---|
| Sustained shift | At least 8 px for at least 200 ms across consecutive measured frames, with no clock gap over 320 ms | Block approval. Secure both camera and mat, recalibrate and repeat. |
| Brief shift | At least one observation reaches 8 px without meeting the hold rule | Inspect and document before approval. |
| Inconclusive | No matches, coverage below 70% or an unmeasured run lasting at least 400 ms, with no shift detected | Inspect camera and file evidence manually. Include a note before approval. |
| Stable | Sufficient coverage without a threshold crossing | Check the remaining evidence and motion decision. |

The audit includes per-frame offsets, match counts and inliers. The review record saves a compact versioned summary. Existing approvals keep their historical audit fields. Import always resets the reviewer decision. Alignment never rewrites the motion verdict. These rules restrict eligibility even if the color detector and pixel replay agree.

A translated image alone cannot distinguish camera movement, scene motion or mat slippage. Measurements are relative to frame one. The check cannot verify the initial calibration, estimate depth or correct arbitrary rotations, zoom, perspective changes, or large translations beyond ±20 source pixels per axis. Dominant moving surfaces and repeated patterns can mislead local correspondence. Missing evidence can yield an inconclusive check. Thresholds are pilot defaults.

### Controlled alignment trials

Run `npm run bench:registration` to regenerate [the alignment results](../public/registration.json). The harness renders the printable SVG at 640 × 360 with two colored blocks, computes the motion decision on those pixels, then JPEG-compresses and decodes 19 frames 100 ms apart for registration. Thirteen conditions each run on four tasks. They include a moving foreground patch, local glare, exposure ramps, small jitter, abrupt and gradual translations, periodic and blank backgrounds, out-of-range displacement and conflicting motion across two halves of the mat. The split case is an engineered disagreement between regions, not a physical parallax simulation.

In this controlled run the estimator flagged 12 of 12 sustained translations, held none of 20 stable trials, identified four transient jumps and abstained on 16 ambiguous cases. The motion detector alone marked all 12 sustained translations ready. Four task variants share the same background per condition. These are synthetic regression checks on a known geometry. Real-world error rates need separate physical recordings. The additional H.264 test in `npm run test:video` checks the bundled Camera bump clip through FFmpeg.

## After placement

Open **Replay → Exit and return**. Wait for the amber audit hold, then use **Loop change**. The block rests in the destination for half a second, leaves it and returns before the last frame. Saving the example for review reruns tracking from the rendered pixels. It cannot enter the accepted index.

The live motion reducer keeps the timestamp and result of the first terminal event. On a successful placement, a separate check compares each later sample with both boxes at that first decision. The audit repeats this independently on decoded frames. Its JSON records the two findings in `continuity.recorded` and `continuity.decoded`. The first observed issue begins at `at`. The `through` field identifies the confirming observation or the last affected frame of a short recovered event. The most severe finding takes precedence. Duplicate findings at the same onset appear once in the interface.

| Evidence after placement | Result |
|---|---|
| No later samples | No coverage. The audit explicitly reports this limit. |
| Both tracks remain visible, stable and the target stays in its zone | No additional restriction. The other visual checks still apply. |
| Movement, scale change or loss of destination overlap followed by recovery before persistence is confirmed | Inspect the evidence. A note is required before approval. |
| A run starting with movement, a scale change or loss of overlap stays abnormal for 200 ms | Hold, even if the last frame looks correct. |
| A run starting with a missing block lasts 600 ms, including recovery at the threshold | Hold. Shorter recovered losses require inspection. |
| A clock gap over 320 ms or an abnormal last observation | Hold. |

Displacement uses the distance between centers divided along each axis by the corresponding reference box dimension. A distance over 0.42 triggers the movement test. The area ratio must remain in [0.48, 1.85]. At least 80% of the target footprint must overlap the confirmed zone. Consecutive abnormal samples form one run, even if the reason changes. No missing coordinates are interpolated.

Single capture targets 750 ms of additional observation after a stable placement. End of media, the 12-second transfer limit or an operator stop can shorten that observation. Batch and command-line analysis check through the last sample of the selected window. No check proves stability outside the available recording. Occlusion, lighting changes or tracker jitter can mimic a second action.

The recorded trace is checked again when saving an approval, exporting an accepted index, building a QA receipt and reconciling that receipt with evidence. Older evidence stays readable for individual recovery. If a previous approval no longer passes, retain the individual archive and review a fresh copy or replacement before building a collection. A receipt alone cannot independently reconstruct the pixels.

### Reproduce the placement trials

Run `npm run bench:continuity` and then `npm run build`. The [raw results](../src/continuity-bench.json) include the task, condition, observed outcome and timing. Each of eight controlled scenarios runs across the four object and bin combinations. Each sequence renders 27 frames 100 ms apart on the printable mat. The harness measures pixels before JPEG encoding and again after decoding, with the same thresholds as the station.

| Cases | Trials | Observed outcome |
|---|---:|---|
| Settled and small jitter | 8 | 8 consistent |
| Exit, exit and return, second action, late occlusion and final-frame exit | 20 | 20 held |
| Brief visibility loss | 4 | 4 marked for inspection |

All 20 adverse trials had an early successful motion decision. Eight also passed the last-frame placement test. Both traces agreed on the severity of all 32 checks. A separate compressed-video test covers the target briefly after placement using FFmpeg and verifies that the CLI detects this even when the initial decision and final picture pass. These controlled tests share the same geometry and color assumptions as the station. They do not measure performance on independent human demonstrations.
