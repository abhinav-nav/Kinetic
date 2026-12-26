/**
 * Offline verification and non-destructive station recovery. Source handles are
 * read-only, including during live backups. Only a private staging copy is changed.
 */
import * as sqlite from 'node:sqlite'
import { createHash } from 'node:crypto'
import {
  chmodSync, closeSync, constants, createReadStream, fsyncSync,
  linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync,
  realpathSync, rmdirSync, rmSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { Identity } from '../server/identity.ts'
import { Projects } from '../server/projects.ts'
import { validate, requireApprovalEvidence } from '../src/archive.ts'
import { instructionConflict } from '../src/instruction.ts'
import { auditSummary, type AuditReport } from '../src/forensics.ts'
import { finalFrame, policy } from '../src/engine.ts'
import { readRelease, type TeamManifest } from '../src/checkRelease.ts'
import type { Item, Release } from '../src/workspaceApi.ts'

const usage = [
  'npm run --silent team:backup -- create NEW_FILE',
  'npm run --silent team:backup -- verify BACKUP [--sha256 HEX]',
  'npm run --silent team:backup -- restore BACKUP NEW_DIRECTORY [--sha256 HEX]',
].join('\n')
const filename = 'workspace.sqlite'
const noFollow = constants.O_NOFOLLOW ?? 0
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
class BackupError extends Error {}
function insist(test: unknown, message: string): asserts test {
  if (!test) throw new BackupError(message)
}

function privateDirectory(dir: string) {
  const st = lstatSync(dir)
  insist(st.isDirectory() && (st.mode & 0o777) === 0o700, 'Private directory required.')
}

function regularFile(file: string) {
  const st = lstatSync(file, { throwIfNoEntry: false })
  insist(st && st.isFile() && st.size >= 100, 'Expected a regular SQLite file. Missing files and links are refused.')
  return st
}

function unused(path: string) {
  insist(!lstatSync(path, { throwIfNoEntry: false }), 'Destination exists. Choose a new path.')
}

function noSidecars(file: string) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    insist(!lstatSync(file + suffix, { throwIfNoEntry: false }), 'A standalone backup without SQLite sidecars is required.')
  }
}

function standalone(path: string) {
  const st = regularFile(path)
  noSidecars(path)
  const fd = openSync(path, constants.O_RDONLY | noFollow)
  try {
    const buf = Buffer.alloc(20)
    insist(readSync(fd, buf, 0, buf.length, 0) === 20 &&
      buf.toString('ascii', 0, 16) === 'SQLite format 3\0' && buf[18] === 1 && buf[19] === 1,
      'Expected a standalone SQLite backup. Do not copy the live database file.')
  } finally { closeSync(fd) }
  return st
}

async function fingerprint(file: string) {
  const digest = createHash('sha256')
  const fd = openSync(file,constants.O_RDONLY | noFollow)
  for await (const part of createReadStream(file,{fd,autoClose:true})) digest.update(part)
  return digest.digest('hex')
}

function catalog(db: sqlite.DatabaseSync) {
  return db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name").all()
}

// Use this build's own schema constructors only on an isolated, empty in-memory
// database. No migration, schema repair, trigger or setup code runs on an input.
function expectedCatalog() {
  const expected = new sqlite.DatabaseSync(':memory:')
  try {
    new Identity(expected)
    new Projects(expected)
    return catalog(expected)
  } finally { expected.close() }
}

function checkSchema(db: sqlite.DatabaseSync) {
  insist(isDeepStrictEqual(catalog(db), expectedCatalog()),
    'Workspace schema mismatch. Use the station version that created the file.')
}

function count(db: sqlite.DatabaseSync, table: string) {
  // Only fixed internal identifiers are supplied to this function.
  return Number(db.prepare('SELECT count(*) AS n FROM '+table).get()!.n)
}

export async function inspectWorkspace(db: sqlite.DatabaseSync) {
  checkSchema(db)
  const checks = db.prepare('PRAGMA integrity_check').all()
  insist(checks.length === 1 && checks[0].integrity_check === 'ok', 'SQLite integrity check failed.')
  insist(!db.prepare('PRAGMA foreign_key_check').get(), 'Broken workspace foreign key.')
  const items = count(db, 'kt_items')
  insist(items === count(db, 'kt_pixels'), 'Missing evidence for a review item.')
  const users = count(db, 'identity_users')
  const owners = Number(db.prepare("SELECT count(*) AS n FROM identity_users WHERE role='owner'").get()!.n)
  insist(owners === 1 || (!users && !count(db, 'kt_projects')), 'Workspace is missing its owner.')

  // SQL integrity alone cannot detect an altered, still well-formed recording.
  // Replay the policy one take at a time and retain only release references.
  const approvals = new Map<string, { project: string, row: TeamManifest['rows'][number] }>()
  try {
    const records = db.prepare(
      'SELECT i.id,i.project,i.take_id,i.source,i.version,i.data,p.evidence,p.report,p.report_hash FROM kt_items i JOIN kt_pixels p ON i.id=p.id'
    )
    for (const row of records.iterate()) {
      const item = JSON.parse(String(row.data)) as Item & {_batch?:unknown}
      const base = validate(JSON.parse(String(row.evidence)))
      const report = JSON.parse(String(row.report)) as AuditReport
      const digest = sha(JSON.stringify({ version: policy.version, take: base }))
      // Links can point outside this snapshot. Check the recorded identity
      // without requiring the referenced take or modifying a legacy row.
      if (item.parentTakeId !== undefined)
        insist(item.parentTakeId === (base.parent ?? null),'Retry metadata differs from the recording.')
      // Restore the same private batch keys that drive duplicate detection.
      // Older station copies lack these accelerators and use canonical evidence.
      if (item._batch !== undefined)
        insist(isDeepStrictEqual(item._batch,base.batch??null),'Batch metadata differs from the recording.')
      if (item.captureSha256 !== undefined) {
        const raw=validate({...base,review:'pending',reviewedAt:undefined,note:'',audit:undefined})
        insist(item.captureSha256===sha(JSON.stringify({version:policy.version,take:raw})),
          'Capture checksum differs from the recording.')
      }
      const audit = sha(String(row.report))
      const simulated = base.origin === 'fixture' || base.origin === 'test'
      const source = createHash('sha256')
      if (base.scene) source.update(JSON.stringify([base.scene,base.command.task,base.samples]))
      else for (const frame of base.frames ?? []) source.update(frame).update('\n')
      const disputed = instructionConflict(base.command)
      const hold = !!disputed || base.result.status !== 'ready' ||
        report.level === 'discrepancy' || report.replay.status !== 'ready'
      insist(item.id === row.id && item.projectId === row.project && item.takeId === row.take_id &&
        item.version === row.version && base.id === item.takeId && digest === item.sha256 &&
        base.review === 'pending' && row.source === source.digest('hex') && item.origin === base.origin &&
        item.simulated === simulated && item.source === base.command.source && item.audit === report.level &&
        isDeepStrictEqual(item.task,base.command.task) && isDeepStrictEqual(item.result,base.result) &&
        item.hold === hold && item.finalFramePass === finalFrame(base.samples.at(-1)!,base.command.task) &&
        report.id === base.id && report.source === base.origin && report.frames.length === base.samples.length &&
        isDeepStrictEqual(report.reference,base.result) && audit === row.report_hash &&
        isDeepStrictEqual(base.audit, auditSummary(report)),
        'Evidence or pixel report mismatch.')
      const take = validate({ ...base, review: item.review, reviewedAt: item.reviewedAt ?? undefined, note: item.note })
      requireApprovalEvidence(take)
      if (take.review === 'accepted') {
        insist(!hold && item.reviewedBy && item.reviewedAt &&
          (report.level !== 'inspect' || take.note.trim()), 'Invalid approval.')
      }
      if (take.review === 'accepted' && (take.origin === 'camera' || take.origin === 'video')) {
        approvals.set(item.id, { project:item.projectId, row:{
          id:item.id, takeId:take.id, origin:take.origin, task:take.command.task,
          decisionMs:take.result.at, reviewedAt:take.reviewedAt!,
          evidenceSha256:sha(JSON.stringify({version:policy.version,take})), auditSha256:audit,
        } })
      }
    }
    for (const row of db.prepare('SELECT * FROM kt_releases').iterate()) {
      const header = JSON.parse(String(row.header)) as Release
      const manifest = await readRelease(JSON.stringify({ ...JSON.parse(String(row.payload)), sha256: header.sha256 }))
      insist(header.id === row.id && manifest.id === row.id && manifest.projectId === row.project &&
        header.sha256 === sha(String(row.payload)) && header.count === manifest.rows.length &&
        header.created === manifest.created && row.snapshot === sha(JSON.stringify(manifest.rows)),
        'Release header or snapshot mismatch.')
      for (const record of manifest.rows) {
        const saved = approvals.get(record.id)
        insist(saved && saved.project === row.project && isDeepStrictEqual(saved.row,record),
          'Release does not match approved evidence.')
      }
    }
  } catch {
    throw new BackupError('Workspace evidence, decision or release validation failed.')
  }
  return { users, projects:count(db,'kt_projects'), items, events:count(db,'kt_events'), releases:count(db,'kt_releases') }
}

function reader(file: string) {
  regularFile(file)
  const source = new sqlite.DatabaseSync(file, { readOnly:true, allowExtension:false })
  try {
    source.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; BEGIN')
    checkSchema(source) // Establish a consistent snapshot even when the station is still writing.
    return source
  } catch (err) {
    source.close()
    throw err
  }
}

async function verify(file: string, expected?: string) {
  const before = standalone(file)
  const sha256 = await fingerprint(file)
  insist(!expected || expected === sha256, 'Backup checksum differs from the supplied digest.')
  const db = reader(file)
  try {
    const counts = await inspectWorkspace(db)
    const after = standalone(file)
    const unchanged = (st:typeof before) => before.dev === st.dev && before.ino === st.ino &&
      before.size === st.size && before.mtimeMs === st.mtimeMs
    const message = 'Backup changed during verification.'
    insist(unchanged(after), message)
    // A filesystem indexer may change metadata alone. Require another digest
    // over the same file before accepting that particular change.
    if (before.ctimeMs !== after.ctimeMs) {
      insist(await fingerprint(file) === sha256 && unchanged(standalone(file)), message)
    }
    return {sha256, bytes:after.size, counts}
  } finally { db.close() }
}

function sync(path: string) {
  const fd = openSync(path, constants.O_RDONLY | noFollow)
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

async function copy(source: string, target: string, restoring: boolean, expected?: string) {
  insist(typeof sqlite.backup === 'function', 'This Node version lacks node:sqlite backup. Use Node 24 or newer.')
  const parent = dirname(target)
  insist(lstatSync(parent).isDirectory(), 'Choose an existing parent directory without a final symlink.')
  unused(target)
  // A directory at a sidecar path can block a live station's next write too.
  insist(!/-(wal|shm|journal)$/i.test(basename(target)), 'Reserved SQLite sidecar name.')
  if (!restoring) noSidecars(target)
  const prior = restoring ? await verify(source, expected) : undefined
  // SQLite can overwrite a backup destination, so it only sees a privately
  // staged file. The final publish operation never overwrites the user's path.
  const staging = mkdtempSync(join(parent,'.kinetic-snapshot-'))
  const staged = join(staging,'snapshot.sqlite')
  const dest = restoring ? join(target,filename) : target
  let newDir: ReturnType<typeof lstatSync> | undefined
  try {
    privateDirectory(staging)
    closeSync(openSync(staged,'wx',0o600))
    const db = reader(source)
    try { await sqlite.backup(db, staged, {rate:256}) } finally { db.close() }
    if (prior) {
      standalone(source)
      insist(await fingerprint(source) === prior.sha256, 'Backup changed during restore.')
    }
    const local = new sqlite.DatabaseSync(staged, {allowExtension:false})
    try {
      local.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON')
      checkSchema(local)
      insist(local.prepare('PRAGMA journal_mode=DELETE').get()?.journal_mode === 'delete',
        'Could not create a standalone snapshot.')
      local.exec('PRAGMA synchronous=FULL')
      if (restoring) {
        local.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE; DELETE FROM identity_sessions; DELETE FROM identity_invites; COMMIT;')
        insist(!count(local,'identity_sessions') && !count(local,'identity_invites'), 'Restored credentials still active.')
      }
    } finally { local.close() }
    chmodSync(staged,0o600)
    insist((regularFile(staged).mode & 0o777) === 0o600, 'Could not enforce private file mode.')
    const result = await verify(staged)
    if (prior) insist(isDeepStrictEqual(prior.counts,result.counts), 'Restored workspace counts differ.')
    sync(staged)
    if (restoring) {
      mkdirSync(target,{mode:0o700})
      newDir = lstatSync(target)
      privateDirectory(target)
      insist(readdirSync(target).length === 0, 'Restore directory is not empty.')
    }
    noSidecars(dest)
    linkSync(staged,dest)
    // If the destination appeared in a race, linkSync fails without replacing it.
    sync(dirname(dest))
    if (restoring) sync(parent)
    return { ...result, ...(restoring ? { backupSha256:prior!.sha256, sessionsCleared:true, invitationsCleared:true } : {}) }
  } catch (err) {
    if (newDir) {
      // Only remove our own directory if it is still empty.
      try {
        const now = lstatSync(target)
        if (now.ino === newDir.ino && now.dev === newDir.dev) rmdirSync(target)
      } catch { /* Never remove any existing file. */ }
    }
    throw err
  } finally {
    rmSync(staging, {recursive:true})
  }
}

export async function teamBackup(args: string[]) {
  const [action, ...paths] = args
  let expected: string | undefined
  if (action !== 'create' && paths.at(-2) === '--sha256') {
    expected = paths.pop()?.toLowerCase()
    paths.pop()
    insist(expected && /^[a-f0-9]{64}$/.test(expected), 'Expected a 64-digit SHA-256 digest.')
  }
  insist(['create','verify','restore'].includes(action) && paths.length === (action === 'restore' ? 2 : 1)
    && paths.every(path => path.trim() && !path.startsWith('-')), usage)
  const first = resolve(paths[0])
  if (action === 'verify') return { action, ...await verify(first,expected) }
  const active = resolve(process.env.KINETIC_TEAM_DIR || '.runtime/team')
  if (action === 'restore') {
    const to = resolve(paths[1])
    insist(to !== active, 'Choose a new directory distinct from KINETIC_TEAM_DIR.')
    return { action, ...await copy(first,to,true,expected) }
  }
  insist(lstatSync(active).isDirectory(), 'Expected a station directory.')
  const source = join(realpathSync(active),filename)
  regularFile(source)
  return {action, ...await copy(source,first,false)}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === '--help') console.log(usage)
  else try {
    const result = await teamBackup(args)
    console.log(JSON.stringify({ok:true, ...result}))
  } catch (err) {
    const message = err instanceof BackupError ? err.message :
      'No verified result. Check the station path, free space and filesystem permissions. Inspect any destination before retrying.'
    console.error(JSON.stringify({ok:false,error:message}))
    process.exitCode = 1
  }
}
