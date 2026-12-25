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
