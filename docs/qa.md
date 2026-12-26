# Review reports and offline verification

A review report captures the decisions in one workstation archive at a point in time. It is useful for reconciling received files against a reviewed collection. It cannot authenticate the person who clicked Approve or prove that the footage represents a physical event.

## Prepare a handoff

1. Open **Review** and select a batch or **All takes**. Review states, task filters and the Camera + uploads or Simulations view affect browsing only. The report covers every saved take in the chosen batch or station.
2. In **Review report**, click **Check & prepare**. The station checks the archive and replays the motion decisions. It shows recorded and simulated counts separately. Check any missing positions, broken retry links or repeated input warnings. A hold can overlap an exclusion or pending record.
3. Download **QA JSON** for machine verification and **Printable HTML** for a readable summary. Open the HTML in a browser to print or save as PDF. It is a self-contained page with no scripts, remote assets or links. The report hash appears at the bottom.
4. To include sensitive take files, expand **Package evidence files**. Choose **Accepted recordings only** for a release or **All records in this report** for a review copy. Select **Prepare ZIP**, wait for the checks and click **Download ZIP**. In supported browsers, **Save directly to a new file** streams to a chosen destination. Keep the archive private.
5. Keep the JSON report from each handoff. After subsequent review, rebuild the same scope and choose **Compare earlier report**. The station checks the earlier report and compares evidence checksums by take ID. Added, missing and changed IDs appear separately. A new decision or reviewer note changes the checksum even if the pictures are unchanged.

A batch triage report from Capture explains which input positions failed, were cancelled or were duplicates. A Review report covers only records still in the local archive. Missing positions can also mean a file was deleted or never imported. A batch with no surviving takes cannot be reconstructed from the queue. Interrupted recordings are never included.

## Choose what to deliver

| Scope | Included evidence | Companion report |
|---|---|---|
| Accepted recordings only | Accepted camera and uploaded takes in the current snapshot | Rebuilt for those records only. It omits other take rows, including simulations. Batch position counts and references to parent IDs can still reveal that other records exist. |
| All records in this report | Every saved take in the selected batch or station, including any pending, excluded and simulated records | The full snapshot. No review decision changes. |

The unencrypted ZIP contains `README.txt`, `review.qa.json`, `review.qa.html` and an `evidence` directory. Each included take has one file named by its full ID. Take files include JPEGs where available, motion measurements, task text, word timing when available and reviewer notes. They omit raw microphone audio. Retain a separate copy of the original report. The README records both report digests when the export is a subset.

Kinetic checks each take against its snapshot digest while writing. Before finalizing the ZIP, it rechecks the original report selection for additions, changes or removals. If that check fails, rebuild the report. Browser downloads buffer up to 128 MiB of compressed data. Direct saving supports a ZIP under 2 GiB and refuses nonempty files. Cancelling a native save can leave an empty file under the newly chosen name. A single evidence bundle must fit the 32 MiB import limit. Select a smaller batch if necessary. You can still open an individual take and choose **Export evidence**.

## Verify in the browser

Extract the ZIP on your device. Under **Review → Verify a received delivery**, choose the extracted `review.qa.json` and select every `.kinetic.json` file inside `evidence`. Click **Verify evidence** and optionally **Save check**. The station checks the received bundles against that report without importing records, changing the local queue or sending files to a service.

Use the accepted-only checkbox only when matching a manually assembled folder of accepted files against an original full report. The ZIP already includes a report covering its exact contents. If files are unreadable, the displayed positions follow the browser selection order. Missing, changed, extra and duplicate IDs are abbreviated on screen. The downloaded check contains full IDs.

## Verify a received directory

Install the project dependencies once with `npm ci`. Use the local command from the project directory. It needs no API key or running server.

```sh
npm run --silent verify:qa -- /path/to/collection.qa.json /path/to/evidence
npm run --silent verify:qa -- /path/to/collection.qa.json /path/to/accepted --accepted
```

The default checks every take in the report, including simulations and exclusions. The second command expects exactly the accepted camera and uploaded files. It fails if the expected set is empty. Only immediate children ending in `.kinetic.json` are considered. The verifier rejects symlinks among those files. It matches the take ID inside each file, independent of the filename, and validates one file at a time.

| Exit | Interpretation |
|---|---|
| 0 | Every expected evidence bundle matched, with no duplicate, unreadable or unexpected bundles. |
| 1 | The set is empty, incomplete, different or contains unexpected evidence. Inspect the output counts and IDs. |
| 2 | The report, directory or arguments were unreadable or invalid. |

A corrupted file can appear as both unreadable and missing because its ID is untrusted. Reports are limited to 16 MiB and each evidence file to 32 MiB. Preserve key order in exported JSON. Whitespace changes are harmless. Reordering fields can invalidate the checksum.

## What the checks establish

- The station reads the full records and queue metadata in a single read-only IndexedDB transaction. It checks key coverage, metadata agreement, schema, sample order, JPEG counts and replayed motion. Checksum work uses Web Crypto. A failed check stops the complete report.
- Every new save or review stores the same SHA-256 digest used by the evidence bundle. Opening, preparing a report or exporting the accepted index verifies it. Older records created before this change have no previous value to compare. They receive a current digest and the label **First check** in the report. The report never changes the archive.
- The review report carries the saved visual audit decision. Creating the report does not decode and track each JPEG afresh. Reopen the take to run the independent visual check. The audit cannot replace physical testing.
- The report excludes free-text instructions, translations, reviewer notes, words, signal data, file names, images, audio and raw tracks. It retains IDs, timestamps, task colors, command source, calibration status, motion timing, visibility, decisions, batch provenance and digests. These identifiers are linkable. Handle them as operational data.
- The browser and command-line verifiers check report structure, totals and SHA-256, replay each supplied bundle, then compare its digest and projected metadata. Checksums detect differences against the retained report. A party able to rewrite every file and the report could create new matching checksums. Keep an independently retained copy.

Run `node_modules/.bin/tsx --test tests/qa.test.ts` for the synthetic archive tests. They include a same-size image substitution, changed decisions, batch gaps, cancelled reports, legacy records, print privacy and directory reconciliation.

Run `node_modules/.bin/tsx --test tests/delivery.test.ts` for ZIP reproduction, accepted-only filtering, both output paths, browser matching, stale reports, cancelled exports and storage errors. The native file writer tests use a simulated file handle.
