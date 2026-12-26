# Back up and restore a Team station

A snapshot covers the Team workspace, including accounts, projects, recordings, pixel reports, review decisions, activity and frozen releases. Browser-only drafts, original videos outside the workspace, server settings and API credentials configured outside the database need separate recovery plans.

**Treat the file as private station data.** It contains recordings, reviewer names, password verifiers and access records. The file is unencrypted. Use trusted, access-controlled storage on an encrypted volume, outside the repository and web root. Keep a second protected copy on a separate device and store its trusted SHA-256 digest separately. Follow the same retention rules as the source data.

Use the matching Kinetic build with its dependencies installed and a Node runtime with `node:sqlite.backup` (Node 24+ recommended). Run commands in the Kinetic project root as the station's operating-system user. Choose an existing private parent directory on a local filesystem supporting Unix permissions, hard links and directory sync. The examples use `/Volumes/Private/kinetic` as a placeholder for that directory.

## 1. Capture committed work

The default input is `.runtime/team/workspace.sqlite`. If the station runs with a custom `KINETIC_TEAM_DIR`, export that same directory in this shell before creating a backup. The command reads the shell environment directly. A missing station fails without creating an empty one.

```sh
backup="/Volumes/Private/kinetic/team-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
npm run --silent team:backup -- create "$backup"
```

The station can remain open. A read-only SQLite transaction pins a consistent view including committed write-ahead log (WAL) entries. Uncommitted work and changes after the snapshot began are excluded. A filesystem copy of just the active database can lose committed changes. Allow room for a full staged copy and for WAL growth while the snapshot is being read.

The tool verifies a private staging file before publishing it as a standalone SQLite file with mode `0600`. Existing destinations, including broken symbolic links, are refused. Even concurrent attempts cannot overwrite one another.

On success, standard output contains one JSON result with `ok`, `action`, `sha256`, `bytes` and counts of users, projects, items, events and releases. Record the digest, counts, capture time and build revision in a separate trusted log. Failures return a nonzero exit status with an error on standard error. If disk or sync errors occur, inspect any output and verify it before use. Retry with a fresh destination.

## 2. Verify the snapshot

Set `expected` to the 64 hexadecimal characters recorded at creation. The digest is optional, but checking against an independent trusted copy helps detect substitution.

```sh
expected='REPLACE_WITH_RECORDED_SHA256'
npm run --silent team:backup -- verify "$backup" --sha256 "$expected"
```

Verification opens a standalone regular file read-only. It rejects WAL-mode inputs, SQLite sidecar files, incompatible schemas, SQLite integrity errors and broken foreign keys. It replays the motion policy, checks evidence and pixel report hashes, and compares frozen manifest rows against the approved evidence. It does not rerun image analysis or authenticate who made the backup. Only restore trusted snapshots. A schema mismatch calls for the corresponding build, without editing the archive.

## 3. Rehearse recovery in a fresh directory

Choose a directory that **does not exist**. The tool refuses existing directories, even empty ones, and the configured live path.

```sh
recovered="/Volumes/Private/kinetic/recovery-$(date -u +%Y%m%dT%H%M%SZ)"
npm run --silent team:backup -- restore "$backup" "$recovered" --sha256 "$expected"
```

Restore verifies the backup, copies it, clears sessions and outstanding invitations in the copy, and verifies the recovered data and counts. It publishes `workspace.sqlite` with mode `0600` in a new directory with mode `0700`. The result includes `backupSha256` for the input and `sha256` for the recovered file. The two digests may differ. Confirm `sessionsCleared` and `invitationsCleared` are true.

The original station and backup remain in place. Accounts, passwords, roles, revocations and login limits return to their snapshot state. Pending claims expire on their original schedule. Everyone must sign in again. Review membership changes made since the backup, especially later revocations, and issue fresh invitations only as needed.

## 4. Switch deliberately

Stop the old station before switching. Keep the original directory intact. With the matching production build ready, start the station using the recovered directory.

```sh
KINETIC_TEAM_DIR="$recovered" npm start
```

Sign in as the owner, compare counts, open a known review and check a frozen release before resuming submissions. Persist the directory setting in the station launcher after acceptance. Switching back to the old directory does not merge new work, so keep writes paused during the check.

## Test without touching station data

```sh
node_modules/.bin/tsx --test tests/teamBackup.test.ts
```

The suite creates disposable stations with synthetic evidence. It covers live WAL recovery, uncommitted changes, permissions, invalidated sessions and invitations, competing writers, existing destinations, broken references, corrupt files, rehearsal data and a frozen release round trip.
