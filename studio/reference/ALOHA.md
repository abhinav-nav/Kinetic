# Should a robot learning team discard abrupt demonstrations?

[Interactive results and CSV](https://kinetic-policy-studio.vercel.app/#aloha) · [Every exclusion and score](aloha_results.json) · [Python experiment](aloha_study.py)

Across 149 ALOHA episodes, removing the four training clips with the sharpest changes in commanded motion raised offline action prediction error in **39 of 45 paired runs**. The filtered models also had higher mean error than an equal-size random exclusion on each task. We would flag these clips for inspection before deciding whether to discard them.

| Public LeRobot task | Episodes | Frames | All data ↓ | Drop sharp changes ↓ | Drop at random ↓ | Change vs all | Worse runs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Coffee](https://huggingface.co/datasets/lerobot/aloha_static_coffee/tree/b144896feb1f37398a862927b22cd3abdf005a6b) | 50 | 55,000 | 0.020635 | 0.021003 | 0.020748 | +1.78% | 14/15 |
| [Battery](https://huggingface.co/datasets/lerobot/aloha_static_battery/tree/06dc3da83c4fd3d1889b00f1dfd3780da8421f64) | 49 | 29,400 | 0.064397 | 0.065191 | 0.064596 | +1.23% | 10/15 |
| [Tape](https://huggingface.co/datasets/lerobot/aloha_static_tape/tree/92955878beb0da15eee5d4d869841577f87e903e) | 50 | 35,000 | 0.017546 | 0.017842 | 0.017796 | +1.69% | 15/15 |

Lower normalized mean absolute action error is better. Compare within each task. The fourth battery fold is an exception. Removing the selected clips lowered mean error by 0.45% across its three seeds.

## Method

1. Read the state and action vectors for all 119,400 frames, recorded at 50 Hz. Verify the pinned Parquet digests, 14 channels, episode IDs and frame order. The inputs are public telemetry. The study does not require video, Sarvam credits or a private dataset.
2. Partition the ordered episode IDs into five contiguous blocks. Validate on one full block at a time. A recording never contributes frames to both training and validation in one fold.
3. Compute the standard deviation of each command channel on the training side only. Within each episode, take second differences, divide by these scales, compute the root mean square across channels and take the 95th percentile over frames. This measures abrupt changes in commands. It cannot identify real mechanical faults or unsafe motion.
4. Exclude the four top-ranked training episodes (roughly 10%). Repeat with four random training episodes drawn without replacement using seed 20261228 plus the zero-based fold index. Equal episode lengths within each task keep the two data budgets identical. Both filters may exclude some of the same clips.
5. Fit Kinetic’s state-based behavior cloning policy for six epochs, with repeat trimming disabled, at seeds 42, 43 and 44. For each task, fold and seed, refit the full control alongside each filter. Check the two control scores, scales and row counts. Report one comparison per task, fold and seed, giving 45 matched triples.
6. Normalize each channel’s absolute error by the unfiltered training action scale. Report the arithmetic mean of the run scores. Percentage change is 100 × (mean filtered error / mean full error − 1).

## Reproduce

From the repository root, run with Python 3.12. The first run downloads only the three pinned telemetry shards. The default cache is `.runtime/aloha`.

```sh
python -m pip install numpy==2.2.6 pyarrow==20.0.0
OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1 python -m studio.reference.aloha_study > replay-aloha.json
```

The checked-in JSON contains the revisions, digests, validation IDs, exclusion IDs, frame counts and per-seed scores. Low-order digits can depend on the numerical runtime.

## Scope

Validation folds overlap in their training data. We use one random subset per fold. Episodes are the grouping unit. The recordings may share operators, sessions and backgrounds. This is a stress test of a specific selection rule. It cannot establish generalization to new robots, task success or safety. The [UR5 study](HOLDS.md) separately tests decisions informed by recorded Sarvam outputs. The ALOHA study evaluates only motion filtering.

Data credits go to the [ALOHA project](https://tonyzhaozh.github.io/aloha/) and LeRobot. The linked dataset cards list MIT for coffee and Apache 2.0 for battery and tape. This repository publishes derived metrics and reproducible code, without redistributing these recordings.
