# Studio verification · 28 December 2026

[Open Studio](https://kinetic-policy-studio.vercel.app/studio) · [Reproduce this workflow](../studio/PROJECTS.md)

## What changed after reviewing the disputed pick

The UR5 experiment starts with a previously recorded eight-hold audit. Episode 14 provides a positive example of a return. Episode 20 has evidence of movement without a confirmed earlier red grip. Replacing “return” with “place” for episode 20 and releasing its hold makes 522 more training frames available after trimming. Correcting episode 14 alone changes an annotation.

The comparison uses six epochs, seed 42, trimming after 0.5 seconds, and a locked source-group split. Scores are normalized mean absolute error on unseen actions. Smaller is better.

| Browser experiment | Held episodes | Curated frames | Validation frames | Unfiltered | Curated |
| --- | ---: | ---: | ---: | ---: | ---: |
| UR5 saved audit | 8 | 14,181 | 4,043 | 0.103775 | 0.105349 |
| UR5 after episode 20 review | 7 | 14,703 | 4,043 | 0.103775 | 0.104644 |
| SO-101 trimmed repeats | 0 | 14,016 | 4,049 | 0.068078 | 0.069053 |

Releasing the disputed hold reduced curated error by **0.67% relative**. The unfiltered policy still had lower error for both robots. These are single-seed experiments. The policy uses state history, so changed membership explains the difference between UR5 runs. No physical rollout or general benefit of curation is established.

The recordings are derived from [EvntCN UR5](https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj/tree/cf97f1fe4c89049a58195ff6ef3c95fbaf079f39) and [Z0217 SO-101](https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset/tree/b9561855e37f51239ef81539744063e2039aacea) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Kinetic uses flattened telemetry and resized viewing clips. These scores belong to the pinned Studio examples. Scores for a different preprocessing pipeline should be evaluated separately.

## Release checks

| Check | Result |
| --- | --- |
| Browser project | Mapped a custom 20 Hz fixture, attached camera and procedure, held one training episode, ran both models, saved, reopened and downloaded the results. |
| Fresh browser | Changed CSV rejected. Matching original and portable project both reproduced scores exactly. Test credential absent from project and ZIP. |
| Reference coverage | UR5 has 53 episodes and 20,613 frames. SO-101 has 50 episodes and 19,178 frames. Checked the desktop view and a 390 px mobile viewport in Chrome. |
| Input routes | Public UR5 ID and SO-101 LeRobot ZIP converted and trained from the production site. Local Parquet and Kinetic split accepted. |
| Live trial | One Samvaad turn using a synthesized question about the real episode 14 recording. Transcript, playable audio response, correction and human confirmation control worked. Clef and semantic checks agreed with the reviewed label. Cowork analyzed the saved-audit fit. |
| Personal connection | One authenticated Hindi-to-English Mayura translation succeeded through production. Simulated invalid credentials returned an error. The verified test was counted against the shared test budget. |
| Limits | Concurrent simulated reservations and separate private Blob writes admitted one winner for the final slot. Shared requests to select or create agents or read a foreign job returned 403 without spending a slot. |
| Python 1.1.0 | Browser-exported UR5 and assembly projects ran on a fresh local service through the installed wheel. Same splits and frame counts. Tested status, prediction, download, deletion and workspace isolation. Native retraining changed the UR5 scores by under 0.00001. |
| Checkpoint replay | Python reproduced the browser preview exactly for both models on each reference robot, comparing 6,240 numeric outputs in total. File hashes verified. |
| Regression | 427 JavaScript tests passed. The optional paid replay of ten translations was skipped. 55 Python tests passed. The standalone trainer ran without network access. |

Live camera and reviewer requests used explicit buttons. Browser rehearsal uses saved answers or a simulated provider unless a separate live test is deliberately run. The tests did not use a physical microphone or command a robot. Personal workspaces, large private jobs and server retention are operator-managed. See [operations](vercel.md) for shutdown instructions.
