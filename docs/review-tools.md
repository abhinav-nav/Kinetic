# From a spoken correction to a measured refit

A placed object and a returned object can look identical in one frame. Kinetic requires evidence of a previous grip and displacement before accepting a return in the UR5 reference. A person makes each inclusion decision. The training model predicts actions from state history. Corrected words travel with the data, and the selection of demonstrations changes the fit.

## Try the two cases

1. Open [Dictate on episode 20](https://kinetic-policy-studio.vercel.app/review#spoken). Listen to the saved correction and compare it with the raw and cleaned text. Use **Use Dictate draft**. Look at wrist frames 153 and 403 and the earlier clip. The red cylinder moved, but the earlier clip lacks a confirmed red grip.
2. Open [Voice Agents](https://kinetic-policy-studio.vercel.app/review#voice). The saved challenge intentionally withholds evidence. The agent asks for the missing facts and offers no draft. Switch to episode 14. The second challenge supplies the earlier red grip and displacement. The agent proposes blue first and a red return second. Try the draft against the episode 20 procedure to see the mismatch. Load the example procedure for episode 14 to check the recovery order. This practice procedure was written for the exercise.
3. For a second reviewer, open [Content Studio](https://kinetic-policy-studio.vercel.app/review#studio). Compare the English and Hindi narration. The subtitles are for discussion. No dub changes a label or a training decision.
4. Save a decision only after inspecting the recording. **Train with my review** refits the reference using your choices. On [Cloud fit](https://kinetic-policy-studio.vercel.app/cloud), upload your own compatible telemetry or start with the public UR5 dataset. Expand **Review training episodes and refit** for the same speech tools. For other datasets, operators must verify the footage themselves. The UR5 object rules apply only to the reference review.
5. Expand **Cowork · Investigate the fit** after training. Inspect the exact numbers, compare the fits, and click a channel to open the action trace. The comparison download includes the scores and any agent suggestion. [View both recorded refits](https://kinetic-policy-studio.vercel.app/cloud#cowork) without credentials.

## Live operations

Kinetic loads saved examples without spending credits. Each live operation goes through the same-origin hosted service. Use the limited shared trial where offered, or enter personal credentials in the relevant panel. [Studio connections](../studio/PROJECTS.md) keep account selection explicit. Keys pass through the server for the request, stay out of exported files and are cleared when the page closes. Only share authorized material. Sarvam can retain the submitted content and bill for use.

| Tool | What the operator sends | What gets used |
| --- | --- | --- |
| [Dictate](https://docs.sarvam.ai/api-reference/dictate/clip) | A 1–15 second recording up to 4 MB, decoded locally into 16 kHz mono PCM, plus the language | A transcript and editable draft. Failed cleanup blocks copying. Each new draft resets confirmation. |
| [Voice Agents](https://docs.sarvam.ai/voice-agents/deploy/sdks/web) | A question or one recorded turn, episode number, workspace coordinates and a Voice Agents key | A fresh Samvaad session. Only a clearly delimited draft can be copied. It remains subject to human review. |
| [Content Studio](https://docs.sarvam.ai/creative/studio-overview) | One English voice note up to ten seconds and a target language | A dubbing job with a preset speaker and cloning disabled. Choose **Check exports** until both WAV and SRT are ready. No camera archive is sent by this control. |
| [Cowork via Managed Agents](https://docs.sarvam.ai/managed-agents/quickstart) | Counts, aggregate errors and up to three action channel deltas by index | A suggestion for the next offline experiment. The service calculates the winner independently. It filters common conflicts such as denying a supplied channel or naming an unknown axis. Review the remaining prose against the scores. It never submits dataset names, task text, footage or trajectories to the analyst. |

For Voice Agents, create a no-tool agent using [the reviewer instructions](../operator/reviewer.txt), commit a version and enter the organization, workspace, agent ID, version and matching SDK key from Samvaad. The ordinary inference credential did not authorize the Voice Agents session in our test. For Cowork, create a private analyst once or supply the ID of an existing Kinetic analyst. Creation stores a deployed version in your account. Save the ID for reuse. A new session is started for each analysis.

## Checks on 27 December 2026

- Live Dictate preserved the objects and verbs in [episode 14](../operator/dictate14.json) and [episode 20](../operator/dictate20.json). Bulbul generated the English test speech. These two cases do not measure field microphone accuracy.
- A committed private Samvaad reviewer answered the [two text challenges](../operator/voice-tests.json) in Sarvam’s dashboard. The SDK in the production bundle passed local WebSocket tests for text and PCM input and playback. Live audio verification followed on 28 December, as described below.
- Content Studio dubbed [two real wrist excerpts](../operator/samples/ur5-20-en.mp4) with generated narration into [Hindi](../operator/samples/ur5-20-hi.mp4) and produced [timed captions](../operator/samples/ur5-20-hi.srt). A separate audio job produced a Hindi WAV and SRT. The deployed endpoint returned both files byte-for-byte. The timed text has not undergone professional translation review.
- [UR5](../operator/cowork-ur5.json) and [SO-101](../operator/cowork-so101.json) used a controlled hold of training episode 0. The analyst correctly identified opposite outcomes. In both runs, Kinetic kept the original ten validation episodes. Scores are offline normalized mean absolute errors, with lower values better.

| Data | Held-out frames | All | Trim repeats | Trim and hold 0 | Largest increase in channel error vs all |
| --- | ---: | ---: | ---: | ---: | ---: |
| UR5 | 4,043 | 0.10378 | 0.10507 | 0.10303 | 0 |
| SO-101 | 4,049 | 0.06808 | 0.06905 | 0.06912 | 5 |

The hold is a controlled experiment separate from the episode 20 correction. No agent chooses a checkpoint or sends commands to hardware. See [reproduction details and limitations](hosted-results.md).

The wrist clips are trimmed, narrated and dubbed adaptations of [EvntCN’s UR5 dataset](https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj/tree/cf97f1fe4c89049a58195ff6ef3c95fbaf079f39) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). SO-101 metrics use [Z0217’s recordings](https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset).

## Live audio verification on 28 December 2026

We exercised the packaged Node handler locally with a separate Samvaad key. The UR5 and SO-101 cameras recorded silent video. Bulbul voiced test questions grounded in the recordings. No person spoke into a microphone during these tests. The audio connection used Sarvam’s live service.

Initial calls clipped the first words and included background sound after the answer. The handler now sends silent frames while the greeting plays, forwards the recorded question after the greeting ends and stops collecting audio at the response completion event. The three final calls returned both a transcript and a playable spoken answer.

| Episode | Review result | Effect on the exported data |
| --- | --- | --- |
| UR5 14 | The reviewer drafted a blue placement followed by a red return after both destinations and previous handling were clarified. | The draft passed the order and recovery checks. |
| UR5 20 | The reviewer rejected “return” because displacement alone could not establish a prior grip. | The test held the episode, then restored it with a verified two-placement correction. |
| SO-101 0 | A second prompt specified the red cube and clear box after the reviewer asked for detail. | The operator review restored the episode with a first-pick annotation. |

The hosted trainer produced six exports. All twelve checkpoints replayed within tolerance. The curated validation error went from 0.105067 to 0.104681 with UR5 episode 20 held, and from 0.069053 to 0.069122 with SO-101 episode 0 held. Restoring the corrected episodes reproduced the original scores. Text remains an annotation for this state-based model. These checks do not measure general speech accuracy or physical robot performance.

A Hindi studio handoff translated back into English with an extra “back” in the placement instruction. That paraphrase stayed outside the training labels.

## Offline regression checks

Run these from the project root with dependencies installed and Chrome available. The SDK test uses the production bundle, which strips provider console logging. It redirects the SDK handshake to an in-process test peer and uses a dummy credential.

```sh
npm run package:web
npm run package:vercel
node --import tsx --test tests/review-tools.test.ts
node scripts/test-reviewer-sdk.mjs
node scripts/test-operator.mjs
```
