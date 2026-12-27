# UR5 reference experiment

The two local files are derived from [EvntCN/ur5-pickplace-2obj at cf97f1f](https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj/tree/cf97f1fe4c89049a58195ff6ef3c95fbaf079f39) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Kinetic converted the original states and actions into two float32 arrays in `ur5.npz`. The accompanying manifest records the numeric digest, episode lengths, recording groups, saved label decisions, original validation split and aggregate response counts from the filmed run. It excludes operator credentials and raw provider traces.

## Refit without a key

From the repository root with Python 3.12 and NumPy installed, use new output directories for each comparison.

```sh
python -m studio.reference.replay .runtime/with-review
python -m studio.reference.replay .runtime/trim-only --motion-only
python .runtime/with-review/predict.py .runtime/with-review/policy.npz --input .runtime/with-review/metrics.json
```

Both commands fit unfiltered and curated policies. The first excludes held training episodes and trims repeats. The second trims repeats alone. Both check the telemetry digest, reconstruct the 34 source groups, reproduce the seed-42 split and verify the exported checkpoints. Scores measure mean absolute action error scaled by the unfiltered training standard deviation per output channel. Smaller values mean closer agreement with the demonstration. Scores vary slightly across numerical runtimes.

## Rebuild the exercise

With the original 53-episode camera ZIP and the matching metrics file from the full service, run `python -m studio.reference.build path/to/camera.zip path/to/metrics.json` from a working copy with the Studio requirements installed. This regenerates the two reference files after checking the source digest, split and errors. It performs no paid requests. The saved evidence belongs only to this exact dataset. User files in the browser trainer never inherit these flags.
