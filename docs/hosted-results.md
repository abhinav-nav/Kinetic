# Reproduce a hosted Kinetic run

On 27 December 2026 we ran two datasets through [Cloud fit](https://kinetic-policy-studio.vercel.app/cloud). Both workflows trained two policies, exported their checkpoints, applied one test exclusion and refit on the original split. We picked episode 0 in advance to test that the control works. This choice makes no claim about the quality of that episode.

| Source | Episodes | Total frames | Validation frames | All data | Trim repeats | Trim and hold episode 0 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [UR5 public revision](https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj/tree/cf97f1fe4c89049a58195ff6ef3c95fbaf079f39) | 53 | 20,613 | 4,043 | 0.10378 | 0.10507 | 0.10303 |
| [SO-101](https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset) telemetry ZIP | 50 | 19,178 | 4,049 | 0.06808 | 0.06905 | 0.06912 |

The final three columns report normalized mean absolute action error after six epochs with seed 42. Lower is better. Compare within each row. Removing the same numbered episode reduced error on one dataset and raised it on the other. Both refits retained the same ten validation episodes and the same unfiltered scores. These are offline measurements. They do not establish physical success, and tuning decisions against this split would require a separate test set.

## Run the comparison

1. Enter `EvntCN/ur5-pickplace-2obj@cf97f1fe4c89049a58195ff6ef3c95fbaf079f39` in Cloud fit. Choose **Start training** and download both policies. The original curated run trims only long repetitions.
2. Expand **Review training episodes and refit**. Inspect episode 0 in both cameras. Use the frame controls to compare the observed picks with the recorded instruction. For a controlled exclusion, enter a reason such as “Test effect of excluding episode 0”. Confirm only after checking the recording. Choose **Hold episode**, then **Refit with decisions**.
3. Compare the new and previous errors. The curated UR5 count should change from 16,436 to 15,954 frames. Download this run separately. The archive includes the review in `review.json`. Remove the hold and select **Refit without decisions** to restore the initial selection.
4. To try your own archive, follow the [ZIP preparation instructions](cloud.md). Open a matching local MP4 or WebM if available. The browser leaves this video on your machine. The recording check is manual. A different ZIP is rejected before the browser sends a refit. In separate server tests, an incorrect snapshot returned 409 and a validation edit returned 422.

The SO-101 upload had SHA-256 `98c9076290f6ae401d2b253dcc9f008f3f2098b880795d1bd05de1812928a904`. A repacked ZIP will have a different digest. Use exactly the original upload when refitting.

## Check the weights independently

From a repository checkout, substitute the paths to your downloads and run the following command. Only NumPy is required.

```sh
uv run --python 3.12 --with numpy==2.2.6 python -m studio.verify_export before.zip after.zip
```

The checker reads the archive without running the code inside. It checks the manifest, split, training decisions and predictions for both checkpoints using the local [inference code](../studio/predict.py). All four cloud exports reproduced the preview within numerical tolerance. Each UR5 model produced 1,680 values and each SO-101 model produced 1,440. The manifest can reveal file changes but cannot prove origin. Replaying preview states does not reproduce the full validation metric.

## Test the Sarvam workflow

In [Operator review](https://kinetic-policy-studio.vercel.app/review), episode 20 pairs real wrist footage with a [sample procedure](../operator/kinetic-ur5-brief.pdf) written for this test. A live Document AI read retained both numbered steps and the exclusion despite changes in the heading layout. Each of [ten Mayura examples](operator-language.md) preserved the red cylinder before the blue cube and the destination. These are examples, with no native-speaker certification. A fresh wrist check used two Clef observations, a 105B proposal and a Prism check. The proposed “return” still needs evidence of an earlier grip and displacement. Reviewers can reject that wording while keeping the recorded motion.

The separate [browser trainer](https://kinetic-policy-studio.vercel.app/train) uses 20 epochs and starts from saved Sarvam decisions. Its [review experiment](../README.md#what-happened-on-real-robot-data) measures a different selection. Both trainers use state history for prediction. A changed annotation alone leaves the numeric fit unchanged.
