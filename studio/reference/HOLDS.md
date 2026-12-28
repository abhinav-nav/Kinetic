# Which robot demonstrations should we keep?

[Explore the results](https://kinetic-policy-studio.vercel.app/?hold=50#benchmarks) · [Inspect episode 50](https://kinetic-policy-studio.vercel.app/studio?example=50) · [Raw scores](hold_study.json) · [Experiment](hold_study.py)

We flagged eight training episodes in a UR5 pick-and-place dataset. Some instructions made a claim the cameras could not confirm. Other clips showed no sustained grip. Throwing out every flagged clip would mix two questions. Can we trust the instruction? Is the motion useful for predicting actions?

**Example** — Episode 50 shows red followed by blue. The proposed instruction says “return” the red cylinder. Episode 49 shows no earlier red grip. A reviewer can correct that word to “place” and decide whether to keep the movement. We tested the effect of adding the 490 frames back into training. Changing the words alone cannot affect this policy, which learns from state histories.

## What we measured

We started with the eight holds and a 0.5-second repeat threshold. We restored one episode at a time, leaving the other seven holds and trimming unchanged. Every row uses the same ten training seeds and validation recordings.

| Episode | Reason for review | Frames restored | Lower error in 10 runs | Mean error ↓ | Change vs eight holds |
| ---: | --- | ---: | ---: | ---: | ---: |
| 19 | No sustained pick | 103 | 6 | 0.105503 | −0.394% |
| [20](PAIRED.md) | Unsupported “return” | 522 | 7 | 0.105289 | −0.596% |
| 22 | Brief gripper pulse | 279 | 6 | 0.105676 | −0.231% |
| 23 | No sustained pick | 152 | 7 | 0.105528 | −0.371% |
| [36](https://kinetic-policy-studio.vercel.app/studio?example=36) | No sustained pick | 140 | 2 | 0.106463 | +0.512% |
| 37 | Unresolved scene change | 436 | 8 | 0.105429 | −0.464% |
| 49 | No sustained pick | 133 | 6 | 0.105970 | +0.047% |
| [50](https://kinetic-policy-studio.vercel.app/studio?example=50) | Unsupported “return” | 490 | 10 | 0.105013 | −0.857% |

The eight-hold policy trained on 14,181 frames and averaged 0.105921. Restoring a clip helped in 52 of 80 comparisons against that baseline. Episode 49 illustrates why the count and magnitude both matter. Six seeds improved, yet mean error rose slightly.

**The unfiltered control had the lowest error in all 80 comparisons.** It kept all 16,570 training frames and averaged 0.103745. This comparison includes both the holds and the trimming rule. The 80 comparisons reuse ten controls on one fixed split. They cannot establish which choice will win on a different split or a physical robot. Choosing a policy after inspecting these scores would require a new test set.

## Reproduce on CPU

From the repository root with Python 3.12, run the following. The bundled [EvntCN UR5 data](README.md) and [audit](decisions.json) let you refit without an API key or new model calls. The original dataset is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

```sh
python -m pip install numpy==2.2.6
python -m studio.reference.hold_study > replayed-holds.json
```

- The split assigns 53 episodes by their 34 source recordings. There are 27 training sources and seven validation sources. The same 4,043 validation frames in ten episodes remain untouched throughout.
- Each pair uses six epochs and a matching seed from 42 to 51. The code checks that the split, scaling and unfiltered control remain fixed. Training counts may differ between episodes because trimming follows the same rule on different recordings.
- Error is mean absolute action error normalized by the training standard deviation of each action channel. Percent change is 100 × (mean restored error / mean held error − 1). The interactive chart also reports the individual paired changes. Small numerical differences between runtimes are expected.

For independent checks, see the [two-robot Cloud fit results](../../docs/hosted-results.md) and [vision and label tests](../../docs/mining.md).
