# Independent workspace pixel audit

A submitted take can include a clean-looking trajectory or an earlier client verdict. The workspace measures the pixels again in a separate local process. It uses the same versioned rules as the station, detects both objects from scratch and compares the new measurements with the recorded trace.

## What a report means

Read the initial decision, the pixel replay and the audit level together. Agreement alone says nothing about whether the operator moved the correct block. The built-in examples illustrate that distinction.

| Synthetic take | Initial verdict | Replayed verdict | Pixel audit | Reviewer implication |
| --- | --- | --- | --- | --- |
| Clean transfer | Ready | Ready | Consistent | Suitable for rehearsing inspection |
| Hidden detour | Wrong block | Wrong block | Consistent | The pixels confirm the error. Hold the take. |
| Exit and return | Ready | Ready | Discrepancy | The block leaves after settling. Hold the take. |

All examples have fixture provenance, a locally parsed instruction and fresh IDs. They contain no external recording or Sarvam request. The renderer and sample timeline are deterministic on the same software build. The examples are simulations and must stay out of real-data releases.

## Server contract

In `server/recheck.ts`, `await exampleTakes()` generates the three takes in the table. `await recheck(take)` returns the full `AuditReport`. The caller should first run the original archive through `unpack()` to check the envelope version and checksum. The worker receives a take object, so it cannot examine the original envelope. If the service requires byte-canonical uploads it must compare the uploaded text against `pack()` at the ingestion boundary.

The worker independently calls `validate()` and rejects unexpected object fields. It reconstructs the scene at each recorded time for fixture takes. For camera, local file and compressed test takes, it requires a JPEG frame for every observation. The native decoder receives only validated bytes. There is no URL or file-path image loader in this flow.

Frame validation checks the data-URL prefix, canonical Base64, station dimensions, one conventional three-channel 8-bit JPEG, scan boundaries and exact end marker. It also checks the decoded dimensions. The pixel reader then passes one 640 × 360 image at a time to `auditPixels()`. Fixture frames are 320 × 180. The report includes independent tracks, color support, box drift, visibility, repeated frames, background registration, motion after placement and lighting and sampling probes. Malformed evidence raises an error. A structurally valid file with disagreeing pixels returns a discrepancy for review.

## Resource limits

| Guard | Behavior |
| --- | --- |
| Process isolation | One disposable Node child per job. Paths and interpreter flags are fixed by the server. The child receives a minimal environment without station keys. |
| Queue | One active job and four waiting per server process. Further jobs receive `BUSY`. |
| Input | Up to 320 frames, 400,000 characters per JPEG URL, 32 MiB per take and 64 MiB total in flight. Metadata is limited to 1 MiB. |
| Deadline | 25 seconds active and 40 seconds including queue time. Timed-out active decoders are killed. Waiting jobs expire without launching. |
| Memory | 160 MiB V8 old space and 8 MiB semi-space. A separate 448 MiB resident memory check runs between frames and before returning a report. Native allocations can briefly exceed a sampled limit. |
| Cleanup | A job releases its slot on child close. A partial reply, startup failure or worker crash cannot produce a successful check. |

`RecheckError.code` distinguishes `INVALID`, `LIMIT`, `BUSY`, `TIMEOUT` and `FAILED`. On every error keep the evidence unverified. Do not substitute an old client summary or auto-approve the take. Rate limits, body-size limits and access control also belong on the HTTP boundary. For an internet-facing deployment add OS-level process limits, a sandbox and deployment-specific load tests.

## Run the isolated tests

From the Kinetic repository after installing the locked dependencies with `npm ci`, run the following command. The server needs the installed `tsx` and `@napi-rs/canvas` packages, which are currently in devDependencies.

```sh
node_modules/.bin/tsx --test tests/recheck.test.ts
```

The tests exercise the three regenerated examples, compressed camera-shaped synthetic frames, a substituted image sequence, malformed and oversized input, queue saturation, deadline cancellation and recovery. All test inputs are synthetic. No devices or credentials are needed.

Independent decoding can catch inconsistencies between images and metadata. It cannot establish who recorded the images, verify that supplied frames cover every real event, prove camera authenticity or certify safe robot controls. The worker and client share the same tracking algorithm, so an algorithmic blind spot can affect both.
