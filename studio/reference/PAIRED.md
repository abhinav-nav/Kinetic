# Should we put episode 20 back?

[Review the recording](https://kinetic-policy-studio.vercel.app/studio?example=20) · [Run the comparison](paired_review.py) · [All ten results](paired_review.csv)

The original review put episode 20 on hold. Its label said to return the red cylinder. The object had moved, but the earlier clip did not establish that the gripper had picked it up. A reviewer could replace “return” with “place” and keep the movement.

We measured the effect of putting that movement back into training. Releasing the hold restored 522 frames after trimming. The policy takes state histories as input. Changing the words alone has no effect on its predictions.

![In seven of ten paired fits, restoring episode 20 lowered the curated model’s error. Unfiltered training did best in every pair.](paired_review.png)

| Training selection | Training frames | Mean normalized absolute action error ↓ |
| --- | ---: | ---: |
| All training data | 16,570 | 0.103745 |
| Eight training episodes held, repeated commands trimmed | 14,181 | 0.105921 |
| Seven held, episode 20 restored, same trimming | 14,703 | 0.105289 |

**What changed**
The restored version had lower error in 7 of 10 paired fits. The mean error fell by 0.60% relative to the eight-hold version. It rose for seeds 43, 50 and 51. Keeping all the training data gave the lowest error for every seed. That comparison includes the effects of both holds and trimming.

**What stayed fixed**
All runs use the [same public EvntCN UR5 sample](README.md), 53 episodes from 34 source recordings. The [saved audit](decisions.json) defines 27 training groups and seven validation groups. Every fit used the same 4,043 validation frames in ten episodes. Each pair uses the same seed for initialization and shuffling, six epochs and a 0.5 second repeat threshold. Each channel’s error is scaled by its standard deviation in the unfiltered training set. The script checks that the split, scaling and unfiltered control agree within each pair.

## Reproduce locally

Run from the repository root with Python 3.12. The telemetry and original decisions come with the repository. No API key, network access during training or robot is needed.

```sh
python -m pip install numpy==2.2.6
python -m studio.reference.paired_review
```

The command prints CSV to standard output. The last column is released error minus held error. Negative means lower error. The chart expresses that difference as a percentage of held error for each seed. The headline change uses the ratio of the two means. The [browser run](../../docs/studio-release.md) used a different numerical runtime, so the last few digits may vary.

Seeds 42 through 51 measure sensitivity to training randomness on one fixed split. These ten runs share their data. They cannot establish performance on new tasks or physical success on a robot.
