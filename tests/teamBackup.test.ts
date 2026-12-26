import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { openStation } from '../server/team.ts'
import { teamBackup } from '../scripts/team-backup.ts'
import { Projects } from '../server/projects.ts'
import { makeSequence } from '../scripts/registration-scenes.ts'
import { makeTake, pack } from '../src/archive.ts'
import { auditPixels } from '../src/forensics.ts'
import type { User, Responses } from '../src/workspaceApi.ts'

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'kinetic-isolated-backup-'))
  const station = join(root,'source')
  const file = join(root,'archive.sqlite')
  const other = join(root,'restored')
  const {db} = openStation(station)
  t.after(() => {
    db.close()
    rmSync(root, { recursive:true })
  })
  const owner: User = {id:randomUUID(), name:'Isolated Test Owner', role:'owner'}
  // Test identities are synthetic placeholders, never live sign-ins.
  db.exec('PRAGMA wal_autocheckpoint=0; PRAGMA wal_checkpoint(TRUNCATE)')
  db.prepare("INSERT INTO identity_users VALUES(?,?,'isolated','owner',1,randomblob(16),randomblob(32),0,NULL)").run(owner.id,owner.name)
  db.prepare("INSERT INTO identity_sessions VALUES('sample-session',?,0,2000000000000)").run(owner.id)
  db.prepare("INSERT INTO identity_invites VALUES('sample-invite','operator',?,2000000000000)").run(owner.id)
  db.exec("INSERT INTO identity_limits VALUES('login',1,2000000000000)")
  const call = (args:string[],dir=station) => new Promise<{code:number, data:any, log:string}>(resolveCommand => {
    // The CLI only knows this test's directory. Never inherit a real station path.
    execFile(process.execPath, ['--import','tsx',resolve('scripts/team-backup.ts'),...args], {
      env:{ PATH:process.env.PATH, KINETIC_TEAM_DIR:dir }, timeout:22000,
    }, (err,stdout,stderr) => {
      const log = stdout+'\n'+stderr
      const json = log.split('\n').find(x=>x.startsWith('{'))
      resolveCommand({code:err ? Number(err.code)||1 : 0, data:json?JSON.parse(json):{}, log})
    })
  })
  return {root,station,file,other,db,owner,call}
}
const hash = (file:string) => createHash('sha256').update(readFileSync(file)).digest('hex')
const n = (db:DatabaseSync, table:string) => db.prepare('SELECT count(*) n FROM '+table).get()!.n

test('online snapshot includes WAL commits, excludes uncommitted changes and restores privately', async t => {
  const {root,db,call,file,other,station} = setup(t)
  db.exec("INSERT INTO kt_projects(id,name,created) VALUES('committed','Confidential sample','2026-01-01')")
  assert.ok(statSync(join(station,'workspace.sqlite-wal')).size > 0)
  db.exec("BEGIN IMMEDIATE; INSERT INTO kt_projects(id,name,created) VALUES('pending','Still writing','2026-01-01')")
  const made = await call(['create',file])
  db.exec('ROLLBACK')
  assert.equal(made.code,0,made.log)
  assert.equal(made.data.counts.projects,1)
  assert.equal(made.data.sha256,hash(file))
  assert.equal(statSync(file).mode & 0o777,0o600)
  assert.doesNotMatch(made.log,/Confidential|sample-session|sample-invite|Isolated Test Owner/)
  assert.equal((await call(['verify',file,'--sha256',made.data.sha256])).code,0)
  const restored = await call(['restore',file,other,'--sha256',made.data.sha256])
  assert.equal(restored.code,0,restored.log)
  assert.equal(restored.data.backupSha256,made.data.sha256)
  assert.equal(restored.data.sessionsCleared,true)
  assert.equal(restored.data.invitationsCleared,true)
  assert.equal(statSync(other).mode & 0o777,0o700)
  assert.equal(statSync(join(other,'workspace.sqlite')).mode & 0o777,0o600)
  const recovered = new DatabaseSync(join(other,'workspace.sqlite'),{readOnly:true})
  try {
    assert.equal(recovered.prepare('SELECT id FROM kt_projects').get()!.id,'committed')
    assert.equal(n(recovered,'identity_sessions'),0)
    assert.equal(n(recovered,'identity_invites'),0)
    assert.equal(n(recovered,'identity_users'),1)
    assert.equal(n(recovered,'identity_limits'),1)
  } finally {recovered.close()}
  assert.equal(n(db,'identity_sessions'),1)
  assert.equal(n(db,'identity_invites'),1)
  assert.equal(hash(file),made.data.sha256)
  assert.deepEqual(readdirSync(root).sort(),['archive.sqlite','restored','source'])
})

test('existing, linked, reserved and live destinations stay untouched', async t => {
  const {db,call,root,file,station,other} = setup(t)
  const existing=join(root,'keep.sqlite')
  writeFileSync(existing,'private existing file')
  const broken=join(root,'broken.sqlite')
  symlinkSync(join(root,'absent-target'),broken)
  for(const to of [existing,broken,join(station,'workspace.sqlite'),join(root,'keep-wal')]) {
    assert.equal((await call(['create',to])).code,1)
  }
  assert.equal(readFileSync(existing,'utf8'),'private existing file')
  assert(lstatSync(broken).isSymbolicLink())
  assert.equal((await call(['create',file])).code,0)
  mkdirSync(other,{mode:0o700})
  for(const dest of [other,station,broken,existing,join(station,'workspace.sqlite-JOURNAL')]) {
    assert.equal((await call(['restore',file,dest])).code,1)
  }
  assert.deepEqual(readdirSync(other),[])
  assert.equal(n(db,'identity_users'),1)
  assert.equal(readFileSync(existing,'utf8'),'private existing file')
  assert.equal((await call(['create',join(root,'invalid.sqlite')], join(root,'no-such-station'))).code,1)
  assert(!existsSync(join(root,'no-such-station')))
})

test('simultaneous creates cannot replace each other and temporary files are cleaned', async t=>{
  const {call,root,file} = setup(t)
  const attempts=await Promise.all([call(['create',file]),call(['create',file])])
  assert.deepEqual(attempts.map(a=>a.code).sort(),[0,1])
  assert.equal(hash(file),attempts.find(a=>a.code===0)!.data.sha256)
  assert.deepEqual(readdirSync(root).sort(),['archive.sqlite','source'])
})

test('metadata changes alone do not invalidate an unchanged snapshot during verification', async t=>{
  const {call,file} = setup(t)
  const made=await call(['create',file])
  assert.equal(made.code,0,made.log)
  const before=statSync(file)
  // Initiating verify takes the first stat before the asynchronous file read.
  const pending=teamBackup(['verify',file,'--sha256',made.data.sha256])
  chmodSync(file,0o400)
  const verified=await pending
  const after=statSync(file)
  assert.equal(before.mtimeMs,after.mtimeMs)
  assert.equal(verified.sha256,made.data.sha256)
  assert.equal(after.mode & 0o777,0o400)
})

test('fails closed on checksum mismatch, active WAL, corruption and schema modification', async t=>{
  const {call,root,file,other,station} = setup(t)
  assert.equal((await call(['create',file])).code,0)
  assert.equal((await call(['verify',join(station,'workspace.sqlite')])).code,1)
  const corrupted=join(root,'corrupted.sqlite')
  writeFileSync(corrupted,readFileSync(file).subarray(0,120))
  const extra=join(root,'wrong-schema.sqlite')
  copyFileSync(file,extra)
  const changed=new DatabaseSync(extra)
  changed.exec("CREATE TRIGGER invalid_trigger AFTER DELETE ON identity_sessions BEGIN DELETE FROM identity_users; END")
  changed.close()
  const alias=join(root,'alias.sqlite')
  symlinkSync(file,alias)
  for(const args of [[file,other,'--sha256','0'.repeat(64)],[corrupted,other],[extra,other],[alias,other]]) {
    assert.equal((await call(['restore',...args])).code,1)
    assert(!existsSync(other))
  }
  writeFileSync(file+'-journal','unexpected orphan sidecar')
  assert.equal((await call(['verify',file])).code,1)
  assert.equal(readFileSync(file+'-journal','utf8'),'unexpected orphan sidecar')
})

test('orphaned records prevent publication even when SQLite can read them',async t=>{
  const {call,db,file,root} = setup(t)
  db.exec("PRAGMA foreign_keys=OFF; INSERT INTO identity_sessions VALUES('orphan','missing',0,1)")
  assert.equal((await call(['create',file])).code,1)
  assert(!existsSync(file))
  assert.deepEqual(readdirSync(root),['source'])
})

test('the rehearsal queue survives backup without qualifying simulations for a release',async t=>{
  const {call,file,db,owner,other}=setup(t)
  const original=new Projects(db)
  const {project}=await original.handle('create',{name:'Isolated rehearsal'},()=>owner) as Responses['create']
  await original.handle('seed',{projectId:project.id},()=>owner)
  const saved=await call(['create',file])
  assert.equal(saved.code,0,saved.log)
  assert.equal(saved.data.counts.items,3)
  assert.equal((await call(['restore',file,other])).code,0)
  const recovered=openStation(other)
  try {
    const {items}=await recovered.projects.handle('list',{projectId:project.id},()=>owner) as Responses['list']
    assert.equal(items.length,3)
    assert.ok(items.every(i=>i.simulated))
    assert.equal(n(recovered.db,'kt_releases'),0)
  } finally { recovered.db.close() }
})

test('an instruction hold survives recovery even when the recorded motion is clean',async t=>{
  const {call,db,file,owner,other}=setup(t)
  const {input,read}=await makeSequence('Fixed mat',{object:'red',bin:'blue'},'Settled')
  const take=makeTake({...input,origin:'test',command:{...input.command,text:'Put green in gold.'}})
  const report=await auditPixels(take,read)
  const projects=new Projects(db,{audit:async()=>report})
  const {project}=await projects.handle('create',{name:'Language test'},()=>owner) as Responses['create']
  const {ids:[id]}=await projects.handle('submit',{projectId:project.id,bundle:await pack(take)},()=>owner) as Responses['submit']
  const saved=await call(['create',file])
  assert.equal(saved.code,0,saved.log)
  assert.equal((await call(['restore',file,other])).code,0)
  const recovered=openStation(other)
  try{
    const {item}=await recovered.projects.handle('open',{id},()=>owner) as Responses['open']
    assert.equal(item.hold,true)
    assert.equal(item.finalFramePass,true)
    assert.match(item.reason,/Instruction check failed/)
  }finally{recovered.db.close()}
})

test('a batch receipt remains idempotent after restoration and corrupted matching keys fail verification',async t=>{
  const {call,db,file,owner,other,root}=setup(t)
  const {input,read}=await makeSequence('Fixed mat',undefined,'Settled')
  const batchId=randomUUID()
  const take=makeTake({...input,origin:'test',clock:{sourceTime:0,width:640,height:360,startUTC:new Date().toISOString()},
    batch:{id:batchId,item:2,total:3,sha256:'b'.repeat(64),durationMs:input.samples.at(-1)!.t}})
  const report=await auditPixels(take,read)
  const projects=new Projects(db,{audit:async()=>report})
  const {project}=await projects.handle('create',{name:'Restorable batch'},()=>owner) as Responses['create']
  const body={projectId:project.id,batchId,bundle:await pack(take),confirm:true}
  const first=await projects.handle('transfer',body,()=>owner) as Responses['transfer']
  assert.equal(first.state,'created')
  assert.equal((await call(['create',file])).code,0)
  assert.equal((await call(['restore',file,other])).code,0)
  const recovered=openStation(other)
  try{
    const again=await recovered.projects.handle('transfer',body,()=>owner) as Responses['transfer']
    assert.equal(again.state,'present')
    assert.deepEqual(again.item,first.item)
    assert.equal(n(recovered.db,'kt_items'),1)
  }finally{recovered.db.close()}
  const original=db.prepare('SELECT data FROM kt_items').get()!.data
  for(const [i,field] of ['_batch.item','captureSha256'].entries()){
    db.prepare("UPDATE kt_items SET data=json_set(?,?,'invalid')").run(original,'$.'+field)
    const bad=join(root,'tampered-'+i+'.sqlite')
    assert.equal((await call(['create',bad])).code,1)
    assert(!existsSync(bad))
  }
})

test('a review and frozen release survive recovery, but altered evidence blocks backup', async t=>{
  const {call,db,file,owner,other,root} = setup(t)
  // Exercise the recorded-file schema with synthetic images only in a temporary DB.
  const {input,read}=await makeSequence('Fixed mat',{object:'red',bin:'blue'},'Settled')
  const take=makeTake({...input,origin:'video',clock:{sourceTime:0,width:640,height:360,startUTC:new Date().toISOString()}})
  const report=await auditPixels(take,read)
  const projects=new Projects(db,{audit:async()=>report})
  const run=<T extends keyof Responses>(action:T,body:unknown)=>projects.handle(action,body,()=>owner) as Promise<Responses[T]>
  const {project}=await run('create',{name:'Test release'})
  const {ids:[id]}=await run('submit',{projectId:project.id,bundle:await pack(take)})
  const {item}=await run('claim',{id,version:1})
  await run('decide',{id,version:item.version,verdict:'accepted',note:'Synthetic review test'})
  const {release}=await run('publish',{projectId:project.id})
  const saved=await call(['create',file])
  assert.equal(saved.code,0,saved.log)
  assert.equal(saved.data.counts.releases,1)
  assert.equal(saved.data.counts.items,1)
  assert.equal((await call(['restore',file,other])).code,0)
  const recovered=openStation(other)
  try {
    const {manifest}=await recovered.projects.handle('manifest',{id:release.id},()=>owner) as Responses['manifest']
    assert.equal((manifest as {sha256:string}).sha256,release.sha256)
    const {item}=await recovered.projects.handle('open',{id},()=>owner) as Responses['open']
    assert.equal(item.review,'accepted')
  } finally { recovered.db.close() }
  db.prepare("UPDATE kt_items SET data=json_set(data,'$.sha256','damaged') WHERE id=?").run(id)
  const target=join(root,'bad.sqlite')
  assert.equal((await call(['create',target])).code,1)
  assert(!existsSync(target))
})
