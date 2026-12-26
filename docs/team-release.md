# Verify a frozen Team release offline

A release lists the approved camera and video takes at the instant the station owner froze the project. Verify it on a local machine before using the evidence. No station login, API key or network call is required after the project dependencies are installed.

## Prepare the handoff

1. Download one manifest from **Frozen manifests** in the Team workspace. Keep the checksum from the trusted station separately. A newer release can contain additional recordings.
2. Download the individual approved evidence files corresponding to that manifest. Use the Team versions after the reviewer made the decision. Local drafts and earlier exports carry different checksums. Put all the matching `.kinetic.json` files in a dedicated flat directory. Keep the manifest separate.
3. Work from the root of the matching Kinetic checkout with its original bundled example clips present. Keep the recordings and directory names private. The following command suppresses npm's own echo of the arguments.

```sh
npm run --silent verify:team -- release.json evidence-folder
```

The verifier processes one evidence file at a time. It reads the explicitly selected manifest and immediate files with the `.kinetic.json` suffix, including uppercase variants. It never follows a path from the manifest or descends into subdirectories. The manifest and evidence files must be regular files. A symbolic link in place of a bundle fails verification. The manifest limit is 16 MiB and the per-bundle limit is 32 MiB. Unrelated files are ignored, so inspect the folder separately for other sensitive material before sharing it.

## Interpret the result

| Exit | Meaning | Next step |
|---|---|---|
| 0 | Every manifest row matches one eligible evidence bundle, with no extra or invalid entries. | Compare the manifest checksum with the trusted station record and keep the verification result. |
| 1 | The folder and manifest were readable, but the evidence set did not reconcile. | Use the counts and numbered positions to locate the affected entries. |
| 2 | The manifest, directory, command arguments or required demonstration assets could not be verified. | Check the release version, policy, manifest checksum, file permissions and project checkout. |

The printed JSON contains counts and positions, without names, paths, IDs, frames, notes, or speech. `manifestRows` positions start at one in the manifest’s original order. `evidencePositions` count the selected evidence filenames from one, sorted with JavaScript’s default case-sensitive string ordering. The report distinguishes five conditions.

- **Missing** means no eligible bundle was available for a manifest take ID. A malformed or rejected file can therefore produce both an invalid file and a missing row.
- **Changed** means the ID matched but the canonical evidence checksum, task, origin, decision time or review timestamp differed.
- **Duplicate** marks a repeated take ID or a repeated image sequence under another ID. Only the first eligible occurrence can satisfy a row.
- **Extra** marks an otherwise eligible bundle whose ID is absent from this snapshot.
- **Invalid** includes broken checksums, malformed archives, unsupported sources, missing recording clocks, failed continuity, unapproved decisions and unreadable files.

## Scope of the proof

The manifest is checked against the station’s release schema and motion policy. Its SHA-256 covers the compact JSON payload in the exact field order emitted by the Team publisher, excluding the final checksum. The verifier rejects empty releases, duplicate records, unknown fields and out-of-order item IDs. Each bundle passes the archive checksum, schema and recorded-motion replay, followed by the post-placement continuity check. The verified fields must match the frozen row. The CLI also compares batch source hashes against the three bundled synthetic clips. A source label alone cannot prove a camera captured a real scene.

**The auditSha256 value references the full server pixel report.** The evidence file includes only an audit summary. The offline verifier cannot independently recompute or authenticate the report from the bundle. For this reason `auditVerified` is always false, even on a successful reconciliation. The tool does not remeasure the JPEGs or independently verify reviewer identity.

The checksums support change detection. Someone able to replace both the manifest and every bundle could calculate new matching checksums. Retain the original manifest digest in a trusted channel outside the handoff.

Run `node_modules/.bin/tsx --test tests/teamRelease.test.ts` to exercise the publisher and verifier together with generated evidence, a temporary database and private test directories.
