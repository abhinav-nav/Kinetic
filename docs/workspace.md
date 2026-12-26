# Team workspace

Use **Workspace** on the running Kinetic station to review robot demonstrations together. The station stores projects, accounts, shared evidence, decisions, and release snapshots in SQLite. The default database is `.runtime/team/workspace.sqlite`. Set `KINETIC_TEAM_DIR` before starting the server to choose another private directory. Keep the database, its companion files, and evidence downloads inside the team's access boundary.

## Try the review without an account

From **Replay** or the workspace sign-in screen, choose **Try a sample review**. The [direct link](http://127.0.0.1:4173/?sample) opens the practice project with no account form, personal queue or capture controls. Inspect each take, compare the moving view with the fixed ending, claim the review and record a decision. **Incident** seeks to the onset of the issue. A split view can open on a later frame inside the playback window to make the displacement visible. Choosing a preview frame never changes the recorded onset or decision.

The three examples are synthetic. The full station renders them and runs its independent pixel checks on first use, then reuses those measurements in memory until restart. The portable reviewer uses reports from packaging time. Each session has its own in-memory SQLite database and a temporary reviewer role. No station account is created. No uploaded footage, release actions, passwords or custom notes are accepted on the practice endpoints.

The sample session is separate from any signed-in workspace. A tab can resume through refresh using session storage. **Reset sample** replaces the project with fresh IDs and clears the decisions, keeping the original 15-minute deadline. **Exit sample** discards the project. Closing the tab alone leaves the temporary project in memory until it expires or the station stops. Up to 12 practice sessions can coexist on one server.

**Check the instruction.** A practice review shows a separate saved Sarvam example for the same task. In a project, only a submitted Sarvam command supplies the transcript, literal quotes, available word timings, translation and Prism result. Inspect the original before relying on the translation. Select **Compare all four tasks** to review the same observed motion under different instructions. A candidate match never changes a label or unlocks an approval. See [instruction checks and limits](instructions.md).

## Rehearse in a persistent team project

1. Open **Workspace** and create the first station owner. Choose a member name of 2–48 characters and a dedicated password of 12–128 characters.
2. Create a project and choose **Load three examples**. This works once per project. The three synthetic transfers include a clean move, movement of the other block, and an object leaving its destination before returning. All three finish in the expected bin.
3. Choose **Inspect hidden risk**. Compare **Incident** with **Final frame**. **Loop at ½×** replays the surrounding motion. Step through individual frames or select a timestamp in **Server recheck**. Check both objects against the submitted instruction.
4. Choose **Claim review**. Add a note with the timestamp and observation, then **Exclude** the held take. Review the clean transfer separately and approve it if the trace supports the instruction. **Activity** shows recent decisions and links back to their evidence.
5. Open **Releases**. Even a reviewer-approved example stays in **Simulations**. Freezing a release requires at least one accepted camera or video recording.

## Run a collection project

The owner opens **Manage team** and creates a role-specific invite. Share the code privately. A teammate on the same station selects **Use invite** within 15 minutes and sets a personal password. Sessions last 12 hours. Sign out before handing over a shared browser. Workspace accounts share access to every project on the station. Use separate browser profiles to isolate personal queues.

| Action | Owner | Operator | Reviewer |
| --- | --- | --- | --- |
| View projects, notes and evidence, download releases | Yes | Yes | Yes |
| Submit a take or load examples | Yes | Yes | — |
| Claim and decide | Yes | — | Yes |
| Manage access, create projects and freeze releases | Yes | — | — |

The owner can also review their own submissions. For independent review, assign different people to the operator and reviewer roles.

## Collect and compare a replacement

An operator can fix a rejected demonstration while the camera is set up. The team keeps both attempts and can trace the replacement back to the reason for the hold.

1. In a signed-in project, an operator or owner opens a held or excluded take and chooses **Record replacement**. Resolve any active review claim first if you want someone else to review the original immediately. Capture opens with the original colors and a new local instruction. Neither the old audio timing nor the reviewer’s notes become evidence for the new attempt.
2. Confirm the task. Edit it or enter a fresh Sarvam instruction if needed. Use a camera or recorded video for recorded work. For a rehearsal, start from a red-to-blue simulation, choose **Clean transfer** and press **Confirm & start**. Switching between simulation and recording or changing either color saves a separate take.
3. After capture, choose **Prepare for project review**. Verify the selected take, project and parent ID. Confirm permission, then choose **Submit to project**. Changing screens alone shares nothing. If you leave Capture first, return through **Workspace → Submit local take** and select the same project and recording.
4. Filter the queue to **Linked attempts**. Open a row, then choose **Compare attempts**. The station checks both submissions and returns one JPEG from the adjacent attempt. Each clock starts at its own recording. For a late exit the preview shows the excursion. For a clean transfer it shows the first confirmed placement. Use **Open review** for the full trajectory and the individual decision.
5. Review the replacement independently. Approving it leaves the original hold, claim and decision unchanged. Each original with one or more valid retries counts once in **Approved replacements** if it was held or excluded. The numerator counts originals with at least one accepted, unheld replacement. A batch filter scopes the originals. The replacement may have been collected separately in the same project.

Only a declared parent ID can link two takes. The entire chain must be in the same project, use the same block and bin, and stay within the same recording or simulation category. Missing parents, ambiguous links and cycles cannot earn recovery credit. This is evidence of a reviewed retry, not proof of physical identity or of an independent reviewer. Simulations never enter releases. The station can compare stored JPEGs only. Procedural fixtures can still show their history.

The [browser test](../tests/browser/retake.test.ts) starts with a synthetic exit and return. It captures a fresh simulated MP4, checks that the original project is still selected after a second project appears, requires sharing permission and approves the replacement. It checks that the original stays held and the second project remains empty.

## Share a batch and resume a transfer

1. In the full station, run **Capture → Batch videos** and choose **Review this batch → Prepare team review**. To return to a previous batch, use **Workspace → Submit local take → Video batch**. Sign in as an operator or owner. A reviewer can read the project and make decisions but cannot submit.
2. Check the destination project, local batch ID, clip numbers, task colors and source labels. Only saved clips are available. Locally excluded clips start unchecked. A simulation always remains separate from recordings. Change the selection as needed, then confirm permission. Choosing a different set of clips clears that permission.
3. Choose **Share**. The browser verifies each selected recording against the local entry and sends one at a time. The project receives the saved images, track positions, timestamps, task and available speech evidence. The browser omits personal notes, local verdicts and the local audit. The station repeats the pixel checks before committing each new item. It records team holds immediately.
4. **Pause after this take** lets the current request finish. Leaving the workspace stops subsequent requests. Already committed items remain in the project. After a lost response, reopen the batch and confirm the remaining selection. If an earlier write succeeded, the station returns its original item and latest decision. An identical retry creates no new review or submission event. A conflict requires inspection and never replaces the earlier recording.
5. **Open project queue** keeps the batch selected for review. The project batch filter applies to the current recordings or simulations tab. A mixed batch appears in both tabs. The count describes the project items in that view and may be smaller than the original source batch. The filter narrows review only. A frozen release still covers the eligible recordings in the project.

Each project enforces unique take IDs and image sequences. Within a source batch it also checks the source file digest, clip position and declared clip count. The first batch transfer on an older project can take longer while the station checks prior metadata. Older items without a capture checksum require a confirmed retry to reconcile them. No background transfer resumes without your confirmation.

## Review a project

- **Submit local take** copies one explicitly selected browser recording to the project after confirmation. The bundle can include images, transcripts, timestamps, tracks, and notes. The original stays in the browser. The server clears the earlier verdict and note, reruns the pixel checks, and rejects duplicate IDs or frame sequences in that project.
- **Hidden risk** counts held takes whose last sample passes the placement check. A hold may indicate incomplete evidence or an instruction conflict. It does not establish that the robot failed. The summary covers the entire selected recording or simulation group, including decided takes. Search and filters narrow the table.
- **Server recheck** reports the replay outcome, differences between stored and recomputed boxes, camera alignment, and agreement under alternative tracking settings. A hard hold blocks approval. Exclude the take and collect a replacement. An **Inspect** finding requires an explanatory note for approval.
- **Claim review** reserves a take for ten minutes. **Give up claim** returns it to the queue. After an expiry or concurrent edit, refresh and check the current owner and version before attempting another decision. Decisions are final. **Activity** lists the project's latest 100 events. Take details show the matching subset.

## Freeze and verify a local release

In **Releases**, the owner chooses **Freeze release** and confirms. The server revalidates accepted recordings and saves a fixed list of eligible camera and video takes. An unchanged batch uses its existing manifest. No release is posted externally.

Choose **Verify** to compare the manifest against the release header and eligible project records. The browser checks the project, release ID, format, count, unique item IDs, matching take IDs, checksum fields and payload SHA-256. **Manifest** runs the same checks before downloading JSON. Later approvals can add eligible takes without changing an earlier snapshot.

## Export the reviewed dataset

Any signed-in member can download a frozen release. **The files are unencrypted.** They can include camera images, transcripts, locations of tracked objects, and reviewer notes. Save them only in a private directory on an authorized device.

1. Record the **Manifest SHA-256** independently for comparison at the destination. Select **Release ZIP**, read the privacy notice and select **Confirm and prepare ZIP**.
2. The station checks the frozen entries and prepares a ZIP of up to 128 MiB. The browser compares the selected release digest, exact transfer length, and SHA-256 of the received bytes with the station's headers. A failed check or cancellation prevents the browser from offering a partial ZIP.
3. When the checks pass, select **Download ZIP**. Check the browser's download list for completion. The UI can confirm that the file was ready and the download was requested. Only the browser can confirm the file reached disk.
4. Open **Verify ZIP offline** to copy a command for the matching Kinetic source folder. Change the path if the file is outside Downloads. This checks the original ZIP against both station checksums and remeasures every frame without extracting the files. See [the verifier guide](team-release.md).
5. If you need individual files, extract `kinetic-<release UUID>.zip` into a fresh private directory. Keep the three entries below together. Each recording has a pair of files named after its **workspace item ID**. The original take ID is stored in the manifest.

```text
release.json
evidence/<item UUID>.kinetic.json
audits/<item UUID>.audit.json
```

### Larger releases and individual files

The same layout works when a release exceeds 128 MiB or a transfer fails. Create empty `evidence` and `audits` directories beside a fresh copy of **Manifest** saved as `release.json`. Under **Verify**, expand **Individual files** for each row. Put **Save evidence** in `evidence` and **Save audit** in `audits`. Both downloads are checked against that row. Preserve the filenames, keep the UTF-8 bytes unchanged and avoid extra files, even hidden ones.

You can also open a take, expand **Evidence file and checksum**, then choose **Download evidence** and **Save private evidence**. The checksum shown in the player covers the pending submission. The released evidence includes the decision, timestamp and final note.

### Check the exported files offline

From the Kinetic checkout with dependencies installed, pass the paths to the extracted files. The command below uses relative paths. Replace them with private paths when the files live elsewhere.

```sh
npm run --silent verify:team -- release.json evidence audits
```

Append `--expect-sha256` followed by the separately recorded **Manifest SHA-256** to check against that specific release. The **ZIP SHA-256** covers the entire downloaded file and serves a different check. The full verifier compares the file inventories and evidence to the frozen rows, reads each audit byte-for-byte, and repeats the pixel measurements. A successful full check exits with status zero, `ok` and `auditVerified` both true. A successful check against the supplied digest also returns `manifestPinned` true.

The release digest covers compact JSON in stored field order before adding the top-level `sha256`. The reviewed evidence digest covers compact JSON containing `version` and `take`. Each row records the server report's `auditSha256` over compact UTF-8 JSON with no trailing newline. These checks detect inconsistencies. They cannot establish camera provenance or prove who physically performed a task.
