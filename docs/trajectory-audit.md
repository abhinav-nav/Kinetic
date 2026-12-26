# Audit exported robot trajectories

Kinetic checks the structure and timing of locally exported robot telemetry and highlights action or state changes worth reviewing. The audit works without a camera, printed mat, video, network service or API key. It does not connect to a robot or send commands. A clean result only indicates that the configured data checks found no issues. It cannot establish safe operation, task success, calibration or actuator response.

## Interactive episode review

Overview uses this same checker. Choose **Try product** to inspect [physical robot recordings](field.md). Open [practice mode](http://127.0.0.1:4173/?station&practice=1) for the synthetic reach sequence. Step between actual samples with the transport buttons or scrub the trace. Choose **Signals** to see individual channels, or rotate the illustrative arm by dragging in the viewport. The arm uses the first three entries of Action or State as joint offsets in radians. Its base yaw, shoulder elevation and relative elbow angle are `0.36 − q0`, `1.14 + q1` and `−1.58 + q2`. The tool stays vertical. This is a reference mechanism with fixed dimensions, independent of the tabletop simulations. It has no calibration or collision model. Imported data starts in Signals. The viewer omits the arm on incompatible poses or browsers without WebGL 2.

**Exclude** and **Keep** advance to the next pending episode. Integrity holds disable Keep. You can add a note, undo your latest decision or reopen any episode. **Export review** downloads `kinetic.decisions.v1` containing frame bounds, statuses, findings, review notes and decisions. Keep identifying details out of notes intended for sharing. Review files omit raw vectors and the input filename. They are local working records and have no effect on team approvals. Overview retains state in memory across station tools. Export before replacing a dataset, reloading or leaving the station.

## Input

Export one row per observation as UTF-8 JSONL or simple CSV. The fields follow LeRobot naming. Convert nested arrays or Parquet records to the flat fields below before import. Preserve each episode's acquisition order, original frame indexes and timestamp units. The checker groups interleaved episodes by ID without sorting observations.

| Field | Required | Interpretation |
| --- | --- | --- |
| `episode_index` | Yes | Nonnegative safe integer, independent per-episode clock |
| `frame_index` | Yes | Nonnegative safe integer, expected to increment by one within an episode |
| `timestamp` | Yes | Finite number of seconds, absolute or relative |
| `action` | Yes | One to 64 numeric command channels in original units |
| `observation.state` | Optional | Flat key with one to 64 numeric state channels |
| `task_index` | Optional | Nonnegative safe integer, used to avoid comparing across task changes |
| `synthetic` | Optional | Boolean true in JSON or true/1 in CSV. Any marked row flags the entire JSON report as containing synthetic data. Absence of the flag does not verify provenance. |

These illustrative rows are synthetic. The first frame can have a nonzero index. A single row is valid, although it provides no cadence estimate.

```jsonl
{"episode_index":7,"frame_index":40,"timestamp":0.0,"action":[0.2,0.8],"observation.state":[0.1,0.78],"task_index":1}
{"episode_index":7,"frame_index":41,"timestamp":0.1,"action":[0.3,0.8],"observation.state":[0.2,0.79],"task_index":1}
```

CSV vector columns use consecutive zero-based suffixes. Their header order can differ from the order of the axes. CSV supports simple numeric cells and surrounding double quotes. Embedded commas, quotes or line breaks in fields are unsupported.

```csv
episode_index,frame_index,timestamp,action.0,action.1,observation.state.0,observation.state.1,task_index
7,40,0.0,0.2,0.8,0.1,0.78,1
7,41,0.1,0.3,0.8,0.2,0.79,1
```

The browser accepts up to 8 MiB, 25,000 rows, 500 episodes and 64 axes per vector. A CSV line can contain up to 65,536 characters. More than 10,000 findings stops the audit so that results cannot silently omit issues. Split larger exports by whole episodes. Invalid JSON, missing required fields, unaddressable rows and invalid clocks fail the file with a line number. Standard JSON cannot encode NaN or Infinity. Use null for unavailable vector values so that the report can identify the affected frames.

## Interpretation

**Hold** marks structural or timing problems. Review raw logging, routing and sampling before using those rows.

- Missing frame intervals report the absent indexes and the timestamps of the two surrounding observations. Repeated or decreasing frame indexes and timestamps preserve input order.
- The default period is the median positive timestamp difference among consecutive frame indexes in that episode. A delay greater than 1.6 periods is flagged once there are at least three such differences. Set an explicit 0.1–1,000 Hz rate to check shorter sequences or a known capture cadence. An inferred rate cannot identify a uniformly wrong frequency. A missing frame interval can also produce a clock-gap finding.
- Vector width is the most frequent nonempty width in each episode, with ties resolved by first appearance. Missing, empty, nonnumeric or nonfinite vector data are held. An entirely absent state stream is allowed. Invalid values appear as null, without imputation.

**Inspect** marks statistical evidence that needs context. These checks use adjacent, valid rows with consecutive indexes, unchanged task ID and spacing between 0.5 and 1.6 periods.

- Each axis is measured in its original units. With eight or more usable steps, estimate the median and median absolute deviation (MAD) of nonzero absolute changes. A jump must exceed eight times the active median, the median plus eight times 1.4826 MAD, 10% of the signal range, twice the active 90th percentile when there are at least 20 changes, and a numeric noise floor. With fewer than eight nonzero changes, flag only a two-step excursion returning to the previous value within tolerance. Normal commands can still trigger inspection. The pinned UR5 profile also compares tool orientations on the rotation group.
- An unchanged prefix or suffix of six or more samples over at least half a second, with a connected transition into or out of motion, is marked for optional review. Both action and state must be unchanged. A full static episode is never trimmed.
- A repeated action becomes a finding when every command channel stays unchanged over at least six samples spanning half a second, while the state changes on at least three steps. Equality uses 32 machine epsilons scaled by the larger magnitude or one. A commanded hold, sensor noise, delayed state updates or repeated logging can all produce this pattern. Without a state trace this rule abstains.

**Clean** means no finding was raised. Short recordings and sparse channels can provide insufficient evidence for the statistical checks.

## Reports and reproducibility

The pure `auditTrajectory(text, {fps})` function returns a serializable `kinetic.trajectory.v1` report. Omitting the options selects per-episode estimation. The in-memory result includes parsed numeric traces, episode summaries and findings with frame intervals, times in seconds and zero-based axes where applicable. The station's JSON export removes raw samples and the input filename. **Export issues** uses `trajectoryIssuesCsv(report)` for a table of findings. Keep the JSON alongside the CSV to retain the synthetic flag. Leaving the audit clears the analysis. The original file remains unchanged.

The deterministic `trajectoryDemo()` generator produces four synthetic episodes at a nominal 30 Hz. Episode 0 is clean. Episode 1 omits frames 20–22, with a matching time gap. Episode 2 repeats the command through frames 15–37. Episode 3 contains a spike on action axis 1, spanning the two steps from frame 31 to 33. There are 237 observations and four findings.

Run the isolated test suite from the project root.

```sh
node_modules/.bin/tsx --test tests/trajectoryAudit.test.ts
```
