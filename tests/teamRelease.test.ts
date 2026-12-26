import {test} from 'node:test'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,writeFile,rm,readFile,symlink} from 'node:fs/promises'
import {readRelease,checkRelease,type TeamManifest} from '../src/checkRelease.ts'
import {verifyTeam} from '../scripts/verify-team.ts'
import {digest,makeTake,pack,unpack,type Take} from '../src/archive.ts'
import {auditPixels} from '../src/forensics.ts'
import {policy,homes,bins} from '../src/engine.ts'
import {Projects} from '../server/projects.ts'
import {makeSequence} from '../scripts/registration-scenes.ts'
import type {Responses} from '../src/workspaceApi.ts'

const at='2026-12-26T01:00:00.000Z'
const clock={startUTC:at,sourceTime:0,width:640,height:360}
const secret='synthetic-confidential'
const readers=(...files:string[])=>files.map(file=>async()=>file)
function approved(offset=1):Take{
  const samples=Array.from({length:15},(_,i)=>({
    t:i*100,green:homes.green,red:i<6?homes.red:{...homes.red,x:bins.blue.x,y:bins.blue.y}
  }))
  const frames=samples.map((_,i)=>'data:image/jpeg;base64,'+Buffer.alloc(160,i+offset).toString('base64'))
  const t=makeTake({origin:'camera',clock,samples,frames,command:{source:'Local',text:secret,task:{object:'red',bin:'blue'}}})
  return {...t,review:'accepted',reviewedAt:at,note:secret,
    audit:{version:'visual-audit-1',level:'consistent',drift95:0,conflicts:0,stable:4,total:4}}
}
async function seal(m:TeamManifest){
  const {sha256,...payload}=m
  return JSON.stringify({...payload,sha256:await digest(JSON.stringify(payload))},null,2)
}
async function manifestFor(...takes:Take[]){
  const rows=await Promise.all(takes.map(async t=>({
    id:randomUUID(),takeId:t.id,origin:t.origin as 'camera'|'video',task:t.command.task,decisionMs:t.result.at,
    reviewedAt:t.reviewedAt!,evidenceSha256:JSON.parse(await pack(t)).sha256 as string,
    auditSha256:await digest('synthetic audit reference '+t.id)
  })))
  rows.sort((a,b)=>a.id<b.id?-1:1)
  return seal({version:'kinetic.release.v1',policy:policy.version,id:randomUUID(),projectId:randomUUID(),created:at,rows,sha256:''})
}

test('server-frozen payloads and accepted exports verify offline in either file order',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  // Render camera-shaped test data in RAM. The disposable database has no real station records.
  const examples=await Promise.all([makeSequence('Fixed mat'),makeSequence('Fixed mat',{object:'green',bin:'gold'})])
  const takes=examples.map(({input})=>makeTake({...input,origin:'video',clock}))
  const projects=new Projects(db,{audit:async take=>auditPixels(take,examples[takes.findIndex(x=>x.id===take.id)].read)})
  const actor={id:randomUUID(),name:secret,role:'owner' as const}
  const call=<T extends keyof Responses>(action:T,body:unknown)=>projects.handle(action,body,()=>actor) as Promise<Responses[T]>
  const projectId=(await call('create',{name:'Test station'})).project.id
  const bundles:string[]=[]
  for(const take of takes){
    const {ids:[id]}=await call('submit',{projectId,bundle:await pack(take)})
    await call('claim',{id,version:1})
    await call('decide',{id,version:2,verdict:'accepted',note:secret})
    bundles.push((await call('bundle',{id})).bundle)
  }
  const {release}=await call('publish',{projectId})
  const raw=JSON.stringify((await call('manifest',{id:release.id})).manifest,null,2)
  assert.equal((await readRelease(raw)).sha256,release.sha256)
  const result=await checkRelease(raw,readers(...bundles.reverse()))
  assert.equal(result.ok,true)
  assert.equal(result.matched,2)
  assert.equal(result.auditVerified,false)
  assert.match(result.auditScope,/cannot independently verify/)
  assert.doesNotMatch(JSON.stringify(result),/synthetic-confidential|data:image|[a-f0-9]{8}-[a-f0-9]{4}/i)
})

test('invalid, empty, reordered or duplicated manifest rows fail before reading evidence',async()=>{
  const m=await readRelease(await manifestFor(approved(),approved(8)))
  await assert.rejects(readRelease(JSON.stringify({...m,created:'2026-12-26T01:01:00.000Z'})))
  const [a,b]=m.rows
  for(const rows of [[],[b,a],[a,a],[a,{...b,takeId:a.takeId}],[a,{...b,evidenceSha256:a.evidenceSha256}]]){
    const raw=await seal({...m,rows})
    let calls=0
    await assert.rejects(checkRelease(raw,[async()=>{calls++;return ''}]))
    assert.equal(calls,0)
  }
  await assert.rejects(readRelease(await seal({...m,rows:[{...a,auditSha256:'bad'}]})))
  await assert.rejects(readRelease(JSON.stringify({...m,unexpected:secret})))
})

test('changed approvals, metadata, missing, duplicate, extra and damaged bundles are distinguishable',async()=>{
  const [a,b,c]=[approved(),approved(3),approved(5)]
  const raw=await manifestFor(a,b)
  const changed=await pack({...a,note:'different review note'})
  const result=await checkRelease(raw,readers(changed,changed,await pack(c),'bad input'))
  assert(!result.ok)
  assert.deepEqual([result.changed,result.missing,result.duplicate,result.extra,result.invalid],[1,1,1,1,1])
  assert.deepEqual(result.evidencePositions,{duplicate:[2],extra:[3],invalid:[4]})
  const m=await readRelease(await manifestFor(a))
  for(const patch of [{decisionMs:1},{origin:'video' as const},{task:{object:'green' as const,bin:'blue' as const}},
    {reviewedAt:'2026-12-26T01:23:45.000Z'}]){
    const updated=await seal({...m,rows:[{...m.rows[0],...patch}]})
    assert.equal((await checkRelease(updated,readers(await pack(a)))).changed,1)
  }
  const cloned={...a,id:randomUUID()}
  const repeated=await checkRelease(await manifestFor(a,cloned),readers(await pack(a),await pack(cloned)))
  assert.equal(repeated.duplicate,1)
  assert(!repeated.ok)
})

test('valid envelope checksums cannot promote a simulation, disputed task, or pending review',async()=>{
  const t=approved(),raw=await manifestFor(t)
  const invalid:Take[]=[
    {...t,origin:'test'},
    {...t,command:{...t.command,source:'Fixture'}},
    {...t,clock:undefined},
    {...t,review:'pending',reviewedAt:undefined},
    {...t,review:'excluded'},
    {...t,command:{...t.command,check:{choice:'unclear',probabilities:{supported:0,contradicted:0,unclear:1},ms:1}}}
  ]
  for(const take of invalid){
    const check=await checkRelease(raw,readers(await pack(take)))
    assert(!check.ok)
    assert.equal(check.invalid,1)
  }
  const file=await pack(t)
  assert.equal((await checkRelease(raw,readers(file.replace(secret,'altered')))).invalid,1)
  assert.equal((await checkRelease(raw,readers(JSON.stringify({...JSON.parse(file),comment:secret})))).invalid,1)
})

test('motion replay followed by a late exit cannot pass even with fresh digests',async()=>{
  const t=approved()
  t.samples.at(-1)!.red=homes.red
  const file=await pack(t)
  assert.equal((await unpack(file)).result.status,'ready')
  const r=await checkRelease(await manifestFor(t),readers(file))
  assert.equal(r.invalid,1)
  assert(!r.ok)
})

test('filesystem verification rejects symlinks and bundled sample hashes without disclosing paths',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'kinetic-release-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const release=join(dir,'release.json'),item=join(dir,secret+'.kinetic.json')
  const take=approved()
  await writeFile(release,await manifestFor(take))
  await writeFile(item,await pack(take))
  assert.equal((await verifyTeam(release,dir)).ok,true)
  const link=join(dir,'copy.kinetic.json')
  await symlink(item,link)
  const invalid=await verifyTeam(release,dir)
  assert.equal(invalid.invalid,1)
  assert.doesNotMatch(JSON.stringify(invalid),/kinetic-release-|synthetic-confidential|\.kinetic\.json/)
  await rm(link)
  const file=await readFile(new URL('../src/clips/clean.mp4',import.meta.url))
  const imitation:Take={...take,origin:'video',batch:{id:randomUUID(),item:1,total:1,durationMs:1400,
    sha256:createHash('sha256').update(file).digest('hex')}}
  await writeFile(release,await manifestFor(imitation))
  await writeFile(item,await pack(imitation))
  const spoof=await verifyTeam(release,dir)
  assert.equal(spoof.invalid,1)
  assert(!spoof.ok)
})

test('CLI exit codes separate a complete release, missing evidence and corrupt manifest',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'kinetic-private-release-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const script=fileURLToPath(new URL('../scripts/verify-team.ts',import.meta.url))
  const path=join(dir,'private-release.json')
  const invoke=()=>{
    const proc=spawnSync(process.execPath,['--import','tsx',script,path,dir],{
      env:{PATH:process.env.PATH},timeout:10000,encoding:'utf8'
    })
    assert.doesNotMatch(proc.stdout+proc.stderr,/kinetic-private-release-|synthetic-confidential|private-release\.json|data:image/)
    return proc
  }
  const take=approved()
  await writeFile(path,await manifestFor(take))
  const missing=invoke()
  assert.equal(missing.status,1)
  assert.equal(JSON.parse(missing.stdout).missing,1)
  await writeFile(join(dir,secret+'.kinetic.json'),await pack(take))
  const ok=invoke()
  assert.equal(ok.status,0)
  assert.equal(JSON.parse(ok.stdout).ok,true)
  await writeFile(path,'{broken')
  const invalid=invoke()
  assert.equal(invalid.status,2)
  assert.equal(invalid.stdout,'')
})
