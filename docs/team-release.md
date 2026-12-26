# Verify a frozen Team release offline

A frozen release lists the approved camera and video takes at the instant the owner froze the snapshot. Kinetic can check the original ZIP directly, verify an extracted handoff or reconcile a set of individually downloaded evidence files.

Work from a matching Kinetic checkout with dependencies installed, including the native canvas decoder and the three original example clips. The verifier runs locally without a station login, API key or network connection. Keep the recording folder private and unchanged until verification finishes.

## Verify a station ZIP without extracting it

In **Workspace → Releases**, prepare the ZIP, download it and expand **Verify ZIP offline**. The generated command includes the two checksums from the current station. Adjust the Downloads path if necessary. For a different computer, retain these two values through a trusted channel independently of the file.

```sh
npm run --silent verify:team -- "$ZIP_PATH" --expect-sha256 "$RELEASE_SHA256" --zip-sha256 "$ZIP_SHA256"
```

The verifier requires both pins. It hashes the file before reading its contents and accepts the station's stored ZIP32 format up to 128 MiB. It reads the archive in memory, checks the manifest and both inventories, then decodes and remeasures one take at a time. It never writes extracted files. Keep the matching Node dependencies available and allow memory for the ZIP, member bytes and the decoder. A successful direct check returns exit code 0 with `ok`, `manifestPinned`, `zipPinned` and `auditVerified` all true. A re-packed ZIP has different bytes and will fail the original ZIP digest check.

## Verify the extracted release

1. Save the full 64-character **Manifest SHA-256** from the trusted station separately. Use the digest of the frozen manifest payload. The ZIP file and the complete `release.json` file each have a different digest.
2. Download the frozen ZIP and extract it into a new private directory. Preserve the exact filenames and file contents. Each pair uses the manifest row's item UUID in its filename. The take UUID is stored inside the evidence.
3. Set `RELEASE_SHA256` to the trusted value and run the verifier against those three extracted paths. The silent npm option suppresses the usual echo of the arguments.

```text
handoff/
  release.json
  evidence/<item-uuid>.kinetic.json
  audits/<item-uuid>.audit.json
```

```sh
npm run --silent verify:team -- handoff/release.json handoff/evidence handoff/audits --expect-sha256 "$RELEASE_SHA256"
```

For a complete verified handoff, require exit code 0, `ok: true`, `auditVerified: true` and `manifestPinned: true`. Either mode accepts `--expect-sha256`. A mismatch stops verification before the first evidence file is decoded. Omitting the option checks internal consistency only. Anyone who can replace the full handoff could also calculate new checksums. Trust must come from outside the extracted files.

Full mode checks every immediate entry of both selected directories. Extra files, including hidden ones, unexpected subdirectories, renamed items, missing pairs and symbolic links in place of files or selected directories fail the check. Use a clean extraction if a file manager adds files. A metadata-only timestamp change triggers a second content comparison. This mode checks the selected files and directories after extraction. Other siblings at the extraction root and the original ZIP are outside its scope.

## Reconcile evidence alone

For an individual manifest download, place the matching Team exports from **after approval** into a dedicated flat directory. Local drafts or older exports have different checksums. The original two-argument command still works.

```sh
npm run --silent verify:team -- release.json evidence-folder
```

This mode scans the immediate files ending in `.kinetic.json`, including uppercase suffix variants, and pairs them by take ID. It ignores unrelated entries and allows renamed bundles. The evidence contains only a summary of the server's pixel report. In this mode `auditSha256` remains a reference, so `auditVerified` is always false and no JPEG replay runs. Inspect the folder separately for other sensitive material before sharing it.

## What gets checked

- **Manifest.** The release schema and policy must match this checkout. SHA-256 covers compact JSON in the exact publisher field order, excluding the final checksum. Rows must be nonempty, unique and ordered by item ID.
- **Evidence.** Each archive passes its schema, checksum, motion replay and post-placement continuity checks. The verifier checks the approval, task, source clock, origin, decision time, review timestamp and evidence digest. It rejects repeated image sequences, disputed instructions and known demonstration batch hashes. Full mode also requires the exact packed JSON serialization.
- **Audits in full mode.** The verifier compares SHA-256 of the exact UTF-8 report bytes to the frozen row. It then strips the review and stored audit summary from the input and runs the station's isolated decoder locally on every JPEG. The complete freshly serialized report must equal the supplied report byte for byte. A trailing newline, byte order mark or pretty printing changes the report.
- **Approval in full mode.** The take ID, source, original result, frame count and timestamps must agree. The decoded motion must replay as ready under the current policy and pass placement continuity. Registration, findings, stress profiles and all frame measurements must reproduce. The stored evidence summary must match the full report. Only consistent reports and inspections accompanied by a reviewer note are allowed.

The verifier processes one take at a time. It accepts regular UTF-8 files up to 16 MiB per manifest, 32 MiB per evidence bundle and 1 MiB per audit. The worker enforces its normal JPEG, memory and time limits. A failed decode or worker timeout cannot pass. For a replay mismatch, check the checkout and native decoder versions against the station before investigating the recording. Exact reproduction can be sensitive to decoder differences.

A passing result establishes consistency with the supplied recording and, when pinned, the trusted snapshot. It cannot establish who controlled the camera, who performed the review or whether a scene was staged.

## Interpret the report

| Exit | Meaning | Next step |
|---|---|---|
| 0 | Every required check for the chosen mode passed. | Confirm the verification mode and digest pin before accepting the handoff. |
| 1 | Evidence or audit entries failed reconciliation. | Use the counts and positions to identify affected entries, then obtain a clean export. |
| 2 | The verifier could not establish a valid manifest or run safely. | Check arguments, trusted digest, policy version, local assets, permissions and input stability. |

The JSON omits paths, filenames, UUIDs, checksums, frames, notes and speech. Top-level counts describe evidence. Full mode adds an `audits` section with separate counts. `manifestRows` uses one-based positions in the manifest. `evidencePositions` and `audits.auditPositions` count selected directory entries from one in JavaScript's default case-sensitive string order.

| Field | Meaning |
|---|---|
| `missing` | A required take or named report is absent. Invalid evidence can also leave a row missing. |
| `changed` | Evidence disagrees with its frozen row or expected name, or report bytes differ from the frozen hash. |
| `duplicate` | A take, image sequence, audit entry or report digest repeats. |
| `extra` | An entry falls outside this release or the required naming scheme. |
| `invalid` | A file could not be read or validated, the evidence failed eligibility, or the pixel report could not be reproduced. |
| `audits.unpaired` | A named audit is present but no matching verified evidence was available for replay. |

Run `node_modules/.bin/tsx --test tests/teamRelease.test.ts` for the isolated tests. They use generated JPEGs and a disposable database, including cases with edited and resealed evidence.
