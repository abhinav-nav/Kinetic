# Team workspace

Use **Workspace** on the running Kinetic station to review robot demonstrations together. The station stores projects, accounts, shared evidence, decisions, and release snapshots in SQLite. The default database is `.runtime/team/workspace.sqlite`. Set `KINETIC_TEAM_DIR` before starting the server to choose another private directory. Keep the database, its companion files, and evidence downloads inside the team's access boundary.

## Rehearse a review without a camera

1. Open **Workspace** and create the first station owner. Choose a member name of 2–48 characters and a dedicated password of 12–128 characters.
2. Create a project and choose **Load three examples**. This works once per project. The three synthetic transfers include a clean move, movement of the other block, and an object leaving its destination before returning. All three finish in the expected bin.
3. Choose **Inspect hidden risk**. Compare **Incident** with **Final frame**. **Loop at ½×** replays the surrounding motion. Step through individual frames or select a timestamp in **Server recheck**. Check both objects against the submitted instruction.
4. Choose **Claim review**. Add a note with the timestamp and observation, then **Exclude** the held take. Review the clean transfer separately and approve it if the trace supports the instruction. **Activity** shows recent decisions and links back to their evidence.
5. Open **Releases**. Even a reviewer-approved example stays in **Simulations**. Freezing a release requires at least one accepted camera or video recording.

## Run a collection project

The owner opens **Manage team** and creates a role-specific invite. Share the code privately. A teammate on the same station selects **Use invite** within 15 minutes and sets a personal password. Sessions last 12 hours. Sign out before handing over a shared browser. Workspace accounts share access to every project on the station. Use separate browser profiles to isolate personal queues.

| Action | Owner | Operator | Reviewer |
| --- | --- | --- | --- |
| View projects, notes, evidence and manifests | Yes | Yes | Yes |
| Submit a take or load examples | Yes | Yes | — |
| Claim and decide | Yes | — | Yes |
| Manage access, create projects and freeze releases | Yes | — | — |

The owner can also review their own submissions. For independent review, assign different people to the operator and reviewer roles.

- **Submit local take** copies one explicitly selected browser recording to the project after confirmation. The bundle can include images, transcripts, timestamps, tracks, and notes. The original stays in the browser. The server clears the earlier verdict and note, reruns the pixel checks, and rejects duplicate IDs or frame sequences in that project.
- **Hidden risk** counts held takes whose last sample passes the placement check. A hold may indicate incomplete evidence or an instruction conflict. It does not establish that the robot failed. The summary covers the entire selected recording or simulation group, including decided takes. Search and filters narrow the table.
- **Server recheck** reports the replay outcome, differences between stored and recomputed boxes, camera alignment, and agreement under alternative tracking settings. A hard hold blocks approval. Exclude the take and collect a replacement. An **Inspect** finding requires an explanatory note for approval.
- **Claim review** reserves a take for ten minutes. **Give up claim** returns it to the queue. After an expiry or concurrent edit, refresh and check the current owner and version before attempting another decision. Decisions are final. **Activity** lists the project's latest 100 events. Take details show the matching subset.

## Freeze and verify a local release

In **Releases**, the owner chooses **Freeze release** and confirms. The server revalidates accepted recordings and saves a fixed list of eligible camera and video takes. An unchanged batch uses its existing manifest. No release is posted externally.

Choose **Verify** to compare the manifest against the release header and eligible project records. The browser checks the project, release ID, format, count, unique item IDs, matching take IDs, checksum fields and payload SHA-256. **Manifest** runs the same checks before downloading JSON. Later approvals can add eligible takes without changing an earlier snapshot.

For a specific row, open its take and expand **Evidence file and checksum**. Choose **Download evidence**, then **Save private evidence**. The reviewed `.kinetic.json` bundle's embedded `sha256` should match the manifest row's `evidenceSha256`. The submission checksum shown in the player covers the original pending record. The reviewed bundle includes the decision, timestamp and final note.

The release digest covers compact JSON in the stored field order before adding the top-level `sha256`. The reviewed evidence digest covers compact JSON containing `version` and `take`. Each row also records the server report's `auditSha256`. These comparisons detect inconsistencies. They cannot establish camera provenance or prove who physically performed a task. The manifest contains references and checksums. Store the associated private bundles separately if the dataset must travel.
