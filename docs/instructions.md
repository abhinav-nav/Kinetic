# What did the operator ask for?

An operator says “Green नहीं, red को blue में डालो।” The first color is the one they corrected. A system that just extracts color names cannot tell which block should move. In the saved text run, Sarvam 105B proposed red to blue and Prism supported that reading. The local parser requested clarification.

There is a harder failure. Both models accepted the first clause of “Put red in blue and then green in gold.” A clean red-to-blue demonstration would now appear to match, even though it covers only half of the request. Kinetic checks for one transfer before calling the models and rechecks instructions at approval time.

## Review one demonstration

1. Compare the original instruction, proposed block and destination. A submitted Sarvam command can include a translation, the quoted phrases used to identify both slots, a separate Prism check and word intervals from Saaras. Word times require aligned tokens. The recorder has its own clock. Selecting a spoken word never scrubs the video.
2. Open **Compare all four tasks**. Kinetic runs each block and destination combination on the recorded positions and on positions measured again from the images. These are two readings of the same camera. The scene never changes when the task changes.
3. Select a row to jump to the incident or confirmed placement. If one different transfer matches, investigate whether the instruction, label or demonstration was wrong. If no transfer matches, inspect the motion for extra actions. Visibility loss, timing gaps or disagreement can make the comparison inconclusive.
4. Keep the submitted task intact. Investigate a conflict and exclude or re-record the episode. The comparison never changes the evidence or releases a held take.

For a controlled contrast use **Replay → Wrong bin → Save to review**, then try **Hidden detour**. Red to gold fits the first motion. No single supported instruction explains the second. The live review uses the same check on the available images, including frames after the first stable placement.

## Reproduce the paired test

Open **Validation → Instruction and motion** or run the following in the source directory with dependencies installed.

```sh
npm run bench:pairing -- --check
```

This runs without credits, microphone or camera. It generates 12 sequences of 27 JPEG frames from the station mat, tracks them before compression, decodes them independently, and checks all four proposed transfers against both traces. The command verifies the stored motion results and joins them to the [saved text decisions](../public/language.json). Omitting `--check` regenerates the motion file.

| Reading | True matches out of 8 | False matches out of 136 | Prompts to clarify out of 12 |
|---|---:|---:|---:|
| Local parser | 6 | 0 | 6 |
| Saved 105B and Prism | 8 | 1 | 3 |
| Same decisions with the single-transfer check | 8 | 0 | 4 |

The 12 prompts include eight valid requests for two tasks and four requests needing clarification. The clips show all four block and destination combinations under three conditions, a stable placement, a later exit and return, and a brief loss of visibility after placement. Each valid request has one stable match. The 136 other pairings include mismatched transfers, ambiguous prompts and cases requiring inspection. A request to clarify is counted once per prompt. A motion match is counted once per pair.

These 144 combinations reuse 12 prompts and 12 simulated sequences. The scope check was informed by the same prompts. This is a regression test with no independent estimate of performance on new tasks, speakers or cameras. The language file stores text decisions. The separate saved speech example uses Bulbul-generated audio.

## Enforcement and limits

The shared instruction check catches explicit contradictions in the supported vocabulary, known denials and multi-step phrases, invalid pairs of literal quotes and any supplied non-supporting Prism decision. The live extractor additionally requires a recognized color in each quote. Missing optional metadata or unknown language alone cannot establish a contradiction. The check cannot authenticate the author or the model behind an uploaded file.

Capture, team approval, release creation and verification apply the same conflict check. An individual file can still be inspected after a rule change. Data that fails current checks cannot enter a new accepted index or pass release verification. A backup integrity check can reject old metadata that disagrees with the current policy. Keep original evidence intact.

The four-way comparison is advisory. A gap or missing measurement anywhere prevents a positive suggestion. Measured centers must agree within 0.2 recorded box dimensions in normalized distance and area ratios must stay within 0.58 to 1.72. The two readings must agree on the result and event times within 200 ms. The motion reducer checks placement and then checks the recorded remainder for further activity. The visual audit separately checks camera registration and other signs of unreliable evidence. Matching motion cannot override a language or visual hold.
