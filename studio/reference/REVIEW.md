# Train with a local UR5 review

1. On the hosted site, open `/review` in the same browser profile you use for training. Inspect the evidence and save one or more training decisions.
2. Open `/train?review=1` on that same origin. Check the new holds, restored episodes and frame count. Expand **See my decisions** to inspect the text that will be exported.
3. Choose **Train with my review**. Compare validation errors and inspect the recorded and predicted actions. Save the ZIP before leaving the page.

**Use saved defaults** returns to `/train` without erasing local decisions. This page runs either the [saved Sarvam review](README.md) or motion filtering alone. A downloaded HTML file opened directly from disk also preserves these two runs. Neither reads the local review. CSV, JSONL and six-recording runs never use or export these choices, even from a reviewed page.

## What changes

The reference contains 53 episodes from [EvntCN/ur5-pickplace-2obj](https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj/tree/cf97f1fe4c89049a58195ff6ef3c95fbaf079f39). The unfiltered model trains on all 16,570 frames from 43 training episodes. The curated model starts with the eight saved training holds. A local **keep** clears a hold and a local **hold** excludes that episode. Other episodes retain the saved choice. Kinetic then trims repeated action labels after their first half-second within each run. The displayed preview count precedes trimming. Results show the final frame count.

Both models use the same ten validation episodes, including all three flagged validation episodes, with 4,043 frames from seven separate recording groups. The worker checks the embedded telemetry digest and compares the resulting split to the reference manifest. No validation record can be edited through this route.

A corrected instruction is an exported annotation. Changing the wording alone has no effect on predictions. Training uses current and past robot states to estimate recorded actions, with no text or camera inputs. Lower validation error means closer agreement with those actions. A review can raise or lower error. This exercise does not test physical task success. Repeatedly tuning decisions against this split limits what the scores tell you about new recordings.

## Local data and exports

The hosted trainer reads only `kinetic.review.v1` from same-origin local storage when requested by the review URL. It does not send choices to a provider or overwrite stored decisions. Browser storage is editable and shared by pages on the same origin. It is not an authenticated audit log. Reload the page if decisions change in another tab. Missing or mismatched data blocks the reviewed fit and leaves the independent file trainer usable.

The review format has exactly four fields. The dataset and telemetry digest must match [decisions.json](decisions.json).

```json
{
  "version": 1,
  "dataset": "EvntCN/ur5-pickplace-2obj",
  "telemetrySHA256": "9c5dd71f485ef33fa5a2668a04e1207141b68df8064f4525b4b400ad66d009b7",
  "decisions": [
    {
      "id": 20,
      "action": "keep",
      "instruction": "Place the red cylinder and blue cube in the storage box.",
      "source": "Local operator",
      "reason": "Removed unsupported wording"
    }
  ]
}
```

A review requires one to 43 distinct integer training IDs and at least one effective training episode kept. Each decision needs exactly the five fields shown. Actions are `keep` or `hold`. Instruction, source and reason are single-line text limited to 500, 80 and 240 UTF-16 code units respectively. Control characters, unpaired surrogates and bidirectional overrides are rejected. Stored JSON is limited to 200,000 code units.

The reviewed ZIP contains the usual two checkpoints, standalone prediction script, model card and metrics. It adds the following artifacts.

- `review.json` records the validated local decisions using the format above.
- `instructions.json` records all 43 training decisions, the effective instructions, human or saved origin, and original instructions and holds.
- `metrics.json` includes `review.mode = "human"`, the local overrides, saved and effective hold IDs, newly held and restored IDs, effective episode records, and zero live labeling requests. The independent metrics download contains the same information.
- `SHA256SUMS` covers every other ZIP member.

Keep private notes out of review fields if sharing downloads. Review the recorded state and action preview, text, and checkpoints before distributing them.

## Offline integration test

After building the trainer from the repository root, run both checks using a disposable Chrome profile managed by Playwright.

```sh
node studio/offline/review.test.mjs .runtime/Kinetic-Train.html
node studio/tests/standalone.mjs .runtime/Kinetic-Train.html
```

The review test serves the generated page from an intercepted origin in an offline browser context. It checks invalid and stale decisions, local membership edits, unchanged validation data, ZIP checksums, safe text rendering, mobile layout, and isolation of custom recordings. The standalone test checks both original reference modes and local CSV and JSONL inputs.
