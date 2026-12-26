# Audit a folder of recordings

The command-line auditor processes local video with the same red and green component detector, optional planar rectification and temporal policy as the capture station. It needs one confirmed transfer task per clip. No voice transcription, API key, microphone, camera or network connection is needed. It ignores audio tracks.

## Verify the installation

Use the repository’s installed Node dependencies, FFmpeg 6 or newer and ffprobe on PATH. Run from the Kinetic repository root.

```sh
node_modules/.bin/tsx scripts/video/audit.ts scripts/video/example.json --strict
node_modules/.bin/tsx --test scripts/video/audit.test.ts
```

The example uses two compressed synthetic H.264 recordings from `src/clips`. On FFmpeg 8.1 the example produced these measurements. Exact frame boundaries can depend on decoder and renderer versions.

| Recording | Samples | First decisive interval | Decision | Final-frame check |
|---|---:|---:|---|---|
| Clean transfer | 72 | 3.500–4.000 s | ready | pass |
| Hidden detour | 72 | 2.417–2.667 s | block | pass |

Both finish with red in blue. In the second clip the green block briefly leaves home. A held decision stays held even if the operator later puts everything in the right place. These are synthetic smoke tests. Physical-camera results require independent recordings.

## Record a real run

Use the [station dimensions and calibration procedure](calibration.md). Keep the camera fixed. Keep both blocks still in their home zones for a second, perform one transfer, then hold the final position for a second. Use a separate clip for each attempt, or specify a separate time window with its own ID. Keep the chosen window within 12 seconds.

Place a JSON manifest alongside the clips. Use non-identifying case IDs. Paths resolve relative to the manifest. This example includes one unlabeled clip and one labeled clip with a manually marked error at 2.3 seconds.

```json
{
  "version": 1,
  "clips": [
    {
      "id": "station-A-01",
      "file": "take-01.mov",
      "task": {"object": "red", "bin": "blue"}
    },
    {
      "id": "station-A-02",
      "file": "take-02.mp4",
      "task": {"object": "green", "bin": "gold"},
      "startMs": 0,
      "durationMs": 8000,
      "expected": "block",
      "eventMs": 2300
    }
  ]
}
```

For oblique footage, copy the `calibration` object from the corresponding station evidence file’s `take.calibration` into the clip entry. Use the same centered 16∶9 crop and the same camera pose. The four normalized points go clockwise from the top left. The [example manifest](../scripts/video/example.json) shows the format with an identity mapping. Omit calibration when analyzing footage already saved in overhead coordinates.

```sh
node_modules/.bin/tsx scripts/video/audit.ts captures/manifest.json --out captures/report.json --tracks
```

- Without `--out`, the JSON report goes to stdout. With `--out`, the destination must be a new JSON file in an existing directory. A compact summary goes to stderr. Keep reports and recordings private.
- `--tracks` adds the normalized boxes and sample times needed to replay the decision with `evaluate`. The report always includes the task, station geometry, timings, visibility, presented frame counts, policy and a SHA-256 digest of the decoded pixel sequence and its timestamps. No source path, frame pixels or audio is stored in the report.
- `--strict` exits 1 when at least one scored label disagrees with the detector. Unlabeled footage is still assessed. Exit 2 indicates invalid input, a problem saving results, unavailable tools or one or more failed decodes. A missing or malformed video appears as an error row and does not cancel the rest of the batch. An invalid manifest stops the whole run before decoding.
- Input limits are 40 clips per manifest, 256 KiB of JSON, 1 GiB per file and 4096 × 2160 pixels per frame, allowing portrait orientation. Supported containers include MP4, M4V, MOV, MKV and WebM with square pixels. Clip paths must be relative. Only local file access is allowed in the input decoder. Review manifests before running them on your machine.
- Decode runs sequentially with one video decoder thread and one filter thread, a 30-second decoder timeout per clip and an eight-second metadata timeout. Only one RGBA frame buffer is assembled at a time. Hardware-dependent CPU processing time is separate from media timing.

## Read the evidence

The station tracks the first displayed video stream, center-cropped to 16∶9 and resized to 640 × 360. The media clock starts at the first decoded frame of the selected window. The sampler keeps the first available frame after approximately 75 ms. It reads frame presentation timestamps in microseconds and rounds to milliseconds, preserving gaps instead of filling them with duplicate frames. The browser samples on its own rendering clock, so timestamp quantization can differ by a frame. The evaluator and its thresholds are shared.

| Field | Interpretation |
|---|---|
| `observed` | `ready` awaits a reviewer, `block` means wrong object, `bin` means wrong destination, `review` means uncertain or incomplete, and `error` means processing failed. No file is automatically accepted. |
| `timing.onsetMs`, `timing.decisionMs` | First relevant threshold and the first terminal decision, both relative to the selected window. A review without an identified interval can have equal times. |
| `evidenceSpanMs` | Evidence accumulated by the motion policy. This excludes wall-clock inference cost, network and speaker delay. |
| `eventMs` | Optional independent human mark, relative to the selected window. Allowed for labeled wrong-block and wrong-bin errors. For wrong bin, mark the first frame of the final stable placement. |
| `labelToDecisionMs` | Decision minus the human mark, in matched error cases only. A negative value means the detector fired before the reviewer’s mark. The summary gives the nearest-rank p95 and the matching sample count. |
| `window.clipped` | The full video continues beyond the selected window. Null means no duration metadata. |
| `evidence.samplesAfterDecision` | Later samples inside the selected window. The temporal verdict latches on the first terminal condition, while the final-frame comparison considers the last sampled image. |
| `continuity` | The strongest issue in later samples after a successful placement. A null value can also mean that the clip ended at the decision. Check the sample count before claiming coverage. |

`summary.labels` is null for a completely unlabeled run. In a labeled run the confusion matrix has expected classes in rows and observed classes in columns, including a separate error column. The `scored` denominator excludes unreadable clips. Inspect `errors` before interpreting any ratio. Compare `falseReady` and `baselineFalseReady` using the same `unsafe` denominator. An operator should mark the ground truth before looking at model decisions.

Visibility gaps, low frame rates, out-of-plane motion, camera movement and repeated colors can all defeat single-camera tracking. A shift after the first terminal decision is outside that decision’s scope. Keep the original media when you need to inspect the full recording.

## Checking camera alignment

Each completed clip includes a `registration` summary from the grayscale [background registration check](forensics.md#background-registration). With `--tracks`, `offsets` follows the same order as `tracks`. The initial reference has a null offset. Unresolved matches are distinct from measured zero displacement. The summary counts sustained shifts under `alignmentHolds` and brief or inconclusive cases under `alignmentChecks`.

This measurement covers the entire selected window, including any material after a latched motion verdict. The browser usually stops shortly after that decision. The CLI decodes the input video directly, while Review checks the archived JPEGs. The measured frames and offsets can therefore differ. `observed` and `--strict` continue to evaluate the color and timing labels. A ready motion verdict alone is insufficient for release. Check registration separately and use the full visual audit before approval.

### After the first decision

The CLI records the first motion decision in `observed`. Scoring and `--strict` compare this decision with the motion label. Inspect `summary.continuityHolds` and `summary.continuityChecks` separately. A discrepancy after a successful transfer prevents approval in the station. A brief anomaly needs human inspection and a note. The CLI examines the original decoded video, while browser Review checks both the recorded trace and stored JPEGs. See [the placement policy](forensics.md#after-placement).

## Browser batch review

Open **Capture → Batch videos**. The operator confirms one transfer for the whole selection. With Sarvam configured, one spoken or typed instruction is checked once. Each saved take keeps that same instruction, language evidence and any available word timing. The words belong to the operator’s instruction session. They are independent of the time axis of each recording.

1. Choose local videos or select **Try three synthetic clips**. For the examples use **Local rules**, leave the red-to-blue instruction and click **Check instruction**. For production trials, separate tasks and simulation sources into different selections.
2. Check the selected task. Mark simulated inputs using **Mark this whole batch as simulated**. Byte-identical copies of the supplied clips are identified automatically even when renamed. Re-encoded versions require a manual declaration.
3. Select **Confirm & run**. Keep the station visible. Processing plays one file at a time, muted. The frame reader uses a 16:9 center crop with the default station coordinates. Prepare a fixed, aligned overhead view. Use Single take or the FFmpeg manifest for perspective correction.
4. Save the **Triage report** before leaving. This JSON file records the outcome for every selected position, including duplicate, failed and stopped inputs. It includes a batch ID, task colors, instruction source, check status, input digests when available, motion decisions and audit summaries. It omits file names, transcript, images, audio and reviewer notes. The digest can link identical copies, so protect it as operational metadata.
5. **Review this batch** opens the saved records in selection order. Switch between uploads and simulations under Queue insights. Open a take to run a fresh evidence check. After a decision, use **Next pending** for another unresolved item in that batch. The accepted index always covers the whole station and excludes simulations. An exported take retains its batch ID, item number, selection count, original file digest and duration.

| Triage label | Meaning |
|---|---|
| Hold | Motion failed or the independent visual audit found a discrepancy. Inspect and exclude or retry. |
| Inspect | A ready motion result needs attention. An inspection warning requires a reviewer note. |
| Review | Motion and audit passed the automatic checks. A human still has to approve it. |
| Duplicate | The same bytes were already saved successfully in this run. The row references that item number. |
| Failed | Verification, decoding or storage failed. The next item can still run. |
| Stopped | No new take was committed for this selection entry. |

### File and timing constraints

Select 1–24 files, at most 64 MiB per file, up to 4096 × 2160 and 12 seconds each with a known duration. The browser must support the codec and video frame callbacks. Decoded presentation timestamps drive sampling, with a minimum interval of 75 ms. The reader checks both ends of the sequence within the 320 ms clock-gap allowance. The file must fit the 24 MiB limit for sampled JPEG data URLs. The motion policy still latches the first decision. The visual audit checks the complete sampled file, including the tail.

Video bytes remain on the workstation. The station stores sampled JPEGs and measured positions locally. It does not store the source file or its name in the archive. SHA-256 identifies identical byte streams within a run. Selection dates reflect local processing time, not when the source scene occurred. Hashes do not establish physical origin. New batches can intentionally reuse the same file.

Stopping or hiding the page cancels ongoing decode and verification. An already-started storage transaction can finish. Earlier committed takes remain available via the batch selector in Review. Repeat cancelled or failed clips from the originals. Browser batch runs do not use the live take recovery journal. Their source files are the recovery path. Keep the report to retain the list of unsuccessful items.

Run `npm run test:video` to exercise the FFmpeg CLI and the batch frame reader. The latter uses real decoded H.264 pixels and simulated browser frame callbacks at 12 Hz. It checks the three supplied files through presentation timestamps, JPEG encoding, fresh image audit and pending review. This harness does not measure browser performance or physical camera accuracy. Run `node_modules/.bin/tsx --test tests/batch.test.ts` for the transaction, deduplication, privacy, cancellation and import checks.
