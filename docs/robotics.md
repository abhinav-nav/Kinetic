# Recorder alignment

Use a Kinetic event to find the exact recorder rows a reviewer should inspect. The tool pairs one take with one episode, fits their clock relationship and creates a separate JSON file. It leaves the source files unchanged. It does not generate control actions, upload data, issue commands, grant training approval or write back to LeRobot.

## Run the included demonstration

From the repository root, install the station dependencies with `npm ci` once. Use Python 3.10+ and the same Node installation as Kinetic. The CSV path uses Python's standard library. No API key or station server is needed.

```sh
python3 scripts/robotics/align.py \
  --source scripts/robotics/example/index.csv --episode 7 \
  --evidence scripts/robotics/example/synthetic-export.json \
  --clock scripts/robotics/example/anchors.json \
  --consent --simulation --out scripts/robotics/example/run.alignment.json
```

The example contains a simulated Kinetic export, artificial frame timestamps and three known sync observations. It includes no robot actions or human recordings. The operation refuses to overwrite an existing output. Choose a new filename to repeat it.

| Measured on the synthetic example | Value |
| --- | --- |
| Offset at Kinetic time zero | 400 ms |
| Relative clock rate | +1,200 parts per million |
| Paired Kinetic samples | 61 of 61 |
| Largest nearest-row difference | 7.2 ms |
| Wrong-block motion through confirmation | 2,400–2,600 ms on the Kinetic clock |
| Same interval in recorder time | 2,802.88–3,003.12 ms |
| Nearest frame IDs within episode 7 | 112–120 inclusive |
| Original global row IDs | 240–248 inclusive |

The 7.2 ms measurement compares two sampled clocks on a constructed recording. A real camera can introduce extra exposure, transport and timestamp error.

## Connect a recorder

1. Export one take from Kinetic's review screen. Use footage and telemetry you have permission to process together. `--consent` records your own authorization attestation. The tool cannot establish ownership or permission independently.
2. Stop recording and select one local CSV, one complete Parquet data shard or a LeRobot v3 dataset directory. For Parquet, install `pyarrow` or replace `python3` in the commands with `uv run --python 3.12 --with pyarrow==20.0.0 python`.
3. Inspect the exact files to bind the time mapping to the take ID, export digest, recorder shard digest and selected episode's frame clock.

```sh
python3 scripts/robotics/align.py --inspect --consent \
  --source /path/to/recording.csv --episode 7 \
  --evidence /path/to/export.kinetic.json
```

4. Make a local copy of [the clock template](../scripts/robotics/example/anchors.json). Copy all five identifiers from inspection. Set `fps` to the nominal telemetry frame rate. Replace every anchor with a measured pair of timestamps in milliseconds. Do not reuse the sample clock. Keep real manifests outside the repository.
5. Run the join and inspect `window`, `quality` and `pairs`. Test or fixture exports require `--simulation`. For camera or video files omit that flag.

```sh
python3 scripts/robotics/align.py --consent \
  --source /path/to/recording.csv --episode 7 \
  --evidence /path/to/export.kinetic.json \
  --clock /path/to/anchors.json --out /path/to/inspection.alignment.json
```

### Record the clock anchors

Use a shared synchronization pulse logged by the external recorder and visible in a camera reference strip away from the block region. For a custom recorder, sample both monotonic clocks at paired events. Capture one at or before the first Kinetic sample, one near the middle and one at or beyond the final sample. The observation span must be at least 500 ms. When using prerecorded footage, include markers around the take and relate them to the same media time origin. The supplied station does not automatically capture external sync pulses.

Use `take.samples[].t` as the Kinetic clock in milliseconds. The recorder clock is the chosen episode's `timestamp` in seconds multiplied by 1,000. Wall-clock creation time, speech word timestamps and network arrival times are unsuitable for this mapping. Keep the two clock sequences strictly increasing. If reliable markers are unavailable, keep the take in the review queue without an alignment. Rebind hashes only after verifying that any changed recording still represents the same trial.

### Source contract

| Column | Meaning |
| --- | --- |
| `index` | Original, nonnegative global integer row identifier |
| `episode_index` | Exact integer episode specified via `--episode` |
| `frame_index` | Original nonnegative frame ID within the episode |
| `timestamp` | Finite, nonnegative episode-relative time in seconds |

CSV needs those four named columns. A single Parquet shard can contain other episodes. The reader selects only the requested one, preserving order and original row IDs. A direct shard must contain the entire requested interval and all anchor times. A direct file cannot establish completeness of the rest of the episode.

In dataset mode the tool reads `meta/info.json`, selects the matching row under `meta/episodes/chunk-*/file-*.parquet`, and resolves the indicated `data/chunk-XXX/file-YYY.parquet`. It validates FPS, length, frame order and the half-open interval from `dataset_from_index` to `dataset_to_index`. The implementation follows [Hugging Face's LeRobotDataset v3 layout](https://huggingface.co/docs/lerobot/en/lerobot-dataset-v3) and [the upstream index calculation](https://github.com/huggingface/lerobot/blob/main/src/lerobot/datasets/dataset_tools.py). This path supports standard single-shard episodes. Custom templates, Lance storage and episodes split across data files require an adapter.

The JSON sidecar uses the same frame keys as [LeRobot dataset scores](https://huggingface.co/docs/lerobot/en/lerobot-dataset-v3#dataset-scores). It is a Kinetic review artifact and cannot be loaded directly via `load_scores`. Only frame identifiers and timing data are projected into the join. The reader also streams the original telemetry file bytes locally to compute a digest without copying sensor values to the output.

## Interpret the result

The adapter invokes the application's own `unpack` under Node, which validates the export checksum, schema and deterministic policy replay. Its statistical model is `recorder_ms = scale × kinetic_ms + offset_ms`, fit by least squares to all anchors. It reports rate error in ppm, maximum and RMS anchor residuals, and the signed difference between each mapped timestamp and its nearest recorded row. Exact nearest-neighbor ties select the earlier row.

Each entry in `pairs` maps one Kinetic sample to its original `index`, `episode_index` and `frame_index`. The recorder may contain additional intermediate frames. Use the inclusive first and last frame indices in `window` to retrieve all of them. A window tagged `violation` identifies a wrong block or bin. A `review` window has unresolved evidence. A `settle` window marks the observed dwell. All are review-only. The checksum detects accidental modification and cannot authenticate a recorder or a reviewer.

| Condition | Default rejection rule |
| --- | --- |
| Clock observations | Fewer than three, no interior observation, incomplete coverage, nonmonotonic times or extrapolation |
| Fit | Absolute skew above 5,000 ppm or any residual above 20 ms |
| Kinetic timeline | Consecutive sample separation above 320 ms |
| Recorder timeline | Missing row IDs or frame IDs, gap over 1.6 nominal periods in the window, or median cadence off by more than 20% |
| Pairing | Any repeated recorder row, unmatched sample or absolute error over the smaller of 55 ms and 0.65 recorder periods |
| Provenance | Digest, episode, take, origin flag or metadata mismatch |

Exit code 0 indicates a written sidecar or successful inspection. Exit code 2 indicates failure. Rejected joins leave no new file. The output uses an exclusive same-directory hard link, so choose a local filesystem supporting hard links. Strict cadence assumptions may reject legitimate variable-rate recordings. Always inspect fast events and contact manually. The adapter observes timing correspondence only.

## Reproduce tests

```sh
python3 -B tests/robotics/test_alignment.py -v
uv run --python 3.12 --with pyarrow==20.0.0 --with numpy python -B -m unittest discover -s tests/robotics -p 'test_[af]*.py' -v
```

The first command runs alignment tests only and skips Parquet if PyArrow is unavailable. The second includes [snapshot import](field.md#prepare-a-local-lerobot-snapshot) with PyArrow and NumPy. Install FFmpeg and ffprobe for the camera test, which uses two short spans of a bundled recording with test metadata. The full suite constructs an actual Parquet shard with adjacent synthetic episodes and separate episode metadata. It also tests corruption, wrong IDs, drift, dropped rows, consent, simulation gating and overwrite prevention. No physical robot or private dataset was used.

To regenerate just the synthetic inputs from the station's renderer and serializer, run `node --import tsx scripts/robotics/example/generate.mts`. This replaces the three included example inputs.
