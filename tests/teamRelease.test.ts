import {test,type TestContext} from 'node:test'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdir,mkdtemp,writeFile,rm,readFile,symlink,rename,chmod,utimes} from 'node:fs/promises'
import {readRelease,checkRelease,maxTeamAuditBytes,type ReleaseFile,type TeamManifest} from '../src/checkRelease.ts'
import {verifyTeam,ReleaseInputs} from '../scripts/verify-team.ts'
import {digest,makeTake,pack,unpack,type Take} from '../src/archive.ts'
import {auditPixels,auditSummary,type AuditReport} from '../src/forensics.ts'
import {policy,homes,bins} from '../src/engine.ts'
import {Projects} from '../server/projects.ts'
import {makeSequence} from '../scripts/registration-scenes.ts'
import type {Responses} from '../src/workspaceApi.ts'

const at='2026-12-26T01:00:00.000Z'
const clock={startUTC:at,sourceTime:0,width:640,height:360}
const secret='synthetic-confidential'
const readers=(...files:string[])=>files.map(file=>async()=>file)
async function folders(t:TestContext){
  const dir=await mkdtemp(join(tmpdir(),'kinetic-private-release-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const evidence=join(dir,'evidence'),audits=join(dir,'audits')
  await mkdir(evidence);await mkdir(audits)
  return {dir,evidence,audits,path:join(dir,'release.json')}
}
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
  const {path,evidence,audits}=await folders(t)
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
    const {report}=await call('open',{id})
    await writeFile(join(evidence,id+'.kinetic.json'),bundles.at(-1)!)
    await writeFile(join(audits,id+'.audit.json'),JSON.stringify(report))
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
  await writeFile(path,raw)
  const full=await verifyTeam(path,evidence,audits,release.sha256)
  assert(full.ok&&full.auditVerified&&full.manifestPinned)
  assert.equal(full.audits?.matched,2)
  assert.doesNotMatch(JSON.stringify(full),/synthetic-confidential|data:image|[a-f0-9]{8}-[a-f0-9]{4}/i)
})

test('invalid, empty, reordered or duplicated manifest rows fail before reading evidence',async()=>{
  const m=await readRelease(await manifestFor(approved(),approved(8)))
  await assert.rejects(readRelease(JSON.stringify(m).replace('{"version":','{"version":"shadowed","version":')))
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
  let opened=false
  await assert.rejects(checkRelease(JSON.stringify(m),[async()=>{opened=true;return ''}],new Set(),
    {expectSha256:'0'.repeat(64)}))
  assert.equal(opened,false)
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
    {...t,command:{...t.command,text:'Put green in gold.'}},
    {...t,command:{...t.command,source:'Sarvam',text:'Put red in blue.',evidence:['red','gold']}},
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

test('macOS metadata changes require the same bytes, including after an edit with a restored timestamp',async t=>{
  const {evidence}=await folders(t)
  const path=join(evidence,'snapshot.json'),stamp=new Date('2026-01-01T00:00:00Z')
  await writeFile(path,'{"a":1}')
  await utimes(path,stamp,stamp)
  const inputs=new ReleaseInputs()
  await inputs.directory(evidence)
  assert.equal(await inputs.file(path,32),'{"a":1}')
  await chmod(path,0o600)
  await chmod(evidence,0o700)
  await inputs.finish()
  await new Promise(resolve=>setTimeout(resolve,10))
  await writeFile(path,'{"a":2}')
  await utimes(path,stamp,stamp)
  await assert.rejects(inputs.finish(),/changed/)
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

async function pixelTake(condition:'Fixed mat'|'Blank mat'='Fixed mat'){
  // Independently render and measure the compressed frames, without relying
  // on the verifier's own decoder to produce its reference report.
  const {input,read}=await makeSequence(condition)
  const pending=makeTake({...input,origin:'camera',clock})
  const report=await auditPixels(pending,read)
  const take:Take={...pending,review:'accepted',reviewedAt:at,note:secret,audit:auditSummary(report)}
  return {take,report}
}
async function extracted(t:TestContext,condition:'Fixed mat'|'Blank mat'='Fixed mat'){
  const paths=await folders(t)
  const {take,report}=await pixelTake(condition)
  const raw=JSON.stringify(report),bundle=await pack(take)
  const manifest=await readRelease(await manifestFor(take))
  const row=manifest.rows[0]
  row.auditSha256=await digest(raw)
  const frozen=await seal(manifest)
  const pin=(await readRelease(frozen)).sha256
  const item=join(paths.evidence,row.id+'.kinetic.json'),audit=join(paths.audits,row.id+'.audit.json')
  await writeFile(paths.path,frozen)
  await writeFile(item,bundle)
  await writeFile(audit,raw)
  return {...paths,raw,bundle,take,report,manifest,row,pin,frozen,item,audit,
    verify:()=>verifyTeam(paths.path,paths.evidence,paths.audits,pin)}
}

test('full mode requires exact bytes, ordered manifest binding and regular files at the item UUIDs',async t=>{
  const {path,dir,evidence,audits,item,audit,raw,bundle,take,verify}=await extracted(t)
  const changed=async()=>{
    const r=await verify()
    assert(!r.ok&&!r.auditVerified)
    return r
  }
  for(const altered of [raw+'\n','\uFEFF'+raw,JSON.stringify(JSON.parse(raw),null,2)]){
    await writeFile(audit,altered)
    assert.equal((await changed()).audits?.changed,1)
  }
  for(const bytes of [Buffer.from([0xff,0x80]),Buffer.alloc(maxTeamAuditBytes+1)]){
    await writeFile(audit,bytes)
    assert.equal((await changed()).audits?.invalid,1)
  }
  await rm(audit)
  assert.equal((await changed()).audits?.missing,1)
  const copy=join(dir,secret+'.json')
  await writeFile(copy,raw)
  await symlink(copy,audit)
  assert.equal((await changed()).audits?.invalid,1)
  await rm(audit)
  await mkdir(audit)
  assert.equal((await changed()).audits?.invalid,1)
  await rm(audit,{recursive:true})
  const swapped=join(audits,take.id+'.audit.json')
  await rename(copy,swapped)
  const auditIssue=await changed()
  assert.equal(auditIssue.audits?.missing,1)
  assert.equal(auditIssue.audits?.extra,1)
  await rename(swapped,audit)
  const wrong=join(evidence,take.id+'.kinetic.json')
  await rename(item,wrong)
  const incomplete=await changed()
  assert.equal(incomplete.missing,1)
  assert.equal(incomplete.extra,1)
  assert.equal(incomplete.audits?.unpaired,1)
  await rename(wrong,item)
  await writeFile(item,bundle+'\n')
  assert.equal((await changed()).invalid,1)
  assert((await verifyTeam(path,evidence)).ok)
  await writeFile(item,bundle)
  const linked=join(dir,'linked')
  await symlink(audits,linked)
  await assert.rejects(verifyTeam(path,evidence,linked+'/'))
  const linkedManifest=join(dir,'linked.json')
  await symlink(path,linkedManifest)
  await assert.rejects(verifyTeam(linkedManifest,evidence,audits))
  // Even a hidden unrelated file is an extra entry in a complete handoff.
  await writeFile(join(audits,'.hidden'),secret)
  await mkdir(join(evidence,'nested'))
  const extra=await changed()
  assert.equal(extra.extra,1)
  assert.equal(extra.audits?.extra,1)
  assert.doesNotMatch(JSON.stringify(extra),/synthetic-confidential|\.hidden|nested|kinetic-private/)
})

test('a fresh manifest digest cannot reconcile a forged pixel report or changed audit summary',async()=>{
  const {take,report}=await pixelTake()
  const manifest=await readRelease(await manifestFor(take))
  const row=manifest.rows[0]
  const check=async(candidate:AuditReport,evidence=take)=>{
    const raw=JSON.stringify(candidate),bundle=await pack(evidence)
    row.evidenceSha256=JSON.parse(bundle).sha256
    row.auditSha256=await digest(raw)
    const result=await checkRelease(await seal(manifest),[
      {name:row.id+'.kinetic.json',read:async()=>bundle}
    ],new Set(),{audits:{
      files:[{name:row.id+'.audit.json',read:async()=>raw}],
      recheck:async pending=>{
        assert.equal(pending.review,'pending')
        assert.equal(pending.note,'')
        assert.equal(pending.audit,undefined)
        assert.equal(pending.reviewedAt,undefined)
        return report
      }
    }})
    assert.equal(result.matched,1)
    return result
  }
  assert((await check(report)).ok)
  const forged:AuditReport[]=[
    {...report,id:randomUUID()},
    {...report,source:'video'},
    {...report,reference:{...report.reference,at:1}},
    {...report,replay:{...report.replay,status:'review'}},
    {...report,frames:report.frames.slice(1)},
    {...report,findings:[{severity:'discrepancy',reason:secret,at:0}]},
    {...report,level:'discrepancy'},
    {...report,registration:{...report.registration,state:'shift'}},
    {...report,profiles:[]},
    {...report,continuity:undefined}
  ]
  const clockShift=structuredClone(report)
  clockShift.frames[2].sample.t++
  forged.push(clockShift)
  for(const fake of forged){
    const result=await check(fake)
    assert(!result.ok&&!result.auditVerified)
    assert.equal(result.audits?.invalid,1)
    assert.equal(result.audits?.changed,0)
  }
  const summary=await check(report,{...take,audit:{...take.audit!,stable:0}})
  assert(!summary.ok)
  assert.equal(summary.audits?.invalid,1)
})

test('one audit cannot stand in for two eligible takes and duplicate entries never pass',async()=>{
  const items=await Promise.all([pixelTake(),pixelTake('Blank mat')])
  const m=await readRelease(await manifestFor(...items.map(i=>i.take)))
  const evidence:ReleaseFile[]=[],audits:ReleaseFile[]=[]
  for(const r of m.rows){
    const {report,take}=items.find(i=>i.take.id===r.takeId)!
    const raw=JSON.stringify(report)
    r.auditSha256=await digest(raw)
    evidence.push({name:r.id+'.kinetic.json',read:()=>pack(take)})
    audits.push({name:r.id+'.audit.json',read:async()=>raw})
  }
  const recheck=async(t:Take)=>items.find(i=>i.take.id===t.id)!.report
  const frozen=await seal(m)
  const verify=()=>checkRelease(frozen,evidence,new Set(),{audits:{files:audits,recheck}})
  assert((await verify()).ok)
  audits.push(audits[0])
  const sameName=await verify()
  assert(!sameName.ok)
  assert.equal(sameName.audits?.duplicate,1)
  audits.pop()
  audits[1].read=audits[0].read
  const cloned=await verify()
  assert(!cloned.ok)
  assert.equal(cloned.audits?.duplicate,1)
  assert.equal(cloned.audits?.changed,1)
  assert.equal(cloned.audits?.matched,1)
})

test('independent JPEG replay detects unseen pixel changes even after evidence and manifest are resealed',async t=>{
  const {take,item,manifest,path,evidence,audits,pin}=await extracted(t)
  const frames=take.frames!.slice()
  frames[10]=frames[0]
  const forged=await pack({...take,frames})
  manifest.rows[0].evidenceSha256=JSON.parse(forged).sha256
  await writeFile(item,forged)
  await writeFile(path,await seal(manifest))
  // Recorded trajectories and the evidence checksum still agree.
  assert((await verifyTeam(path,evidence)).ok)
  await assert.rejects(verifyTeam(path,evidence,audits,pin))
  const full=await verifyTeam(path,evidence,audits)
  assert(!full.ok&&!full.auditVerified)
  assert.equal(full.audits?.invalid,1)
  assert.equal(full.audits?.changed,0)
})

test('CLI supports a separate trusted digest in both modes, including an inspected take with a note',async t=>{
  const {path,evidence,audits,pin,report,audit}=await extracted(t,'Blank mat')
  assert.equal(report.level,'inspect')
  const script=fileURLToPath(new URL('../scripts/verify-team.ts',import.meta.url))
  const invoke=(...args:string[])=>{
    const proc=spawnSync(process.execPath,['--import','tsx',script,path,evidence,...args],{
      env:{PATH:process.env.PATH},timeout:15000,encoding:'utf8'
    })
    assert.doesNotMatch(proc.stdout+proc.stderr,/kinetic-private-release-|synthetic-confidential|data:image|[a-f0-9]{8}-[a-f0-9]{4}|[a-f0-9]{64}/i)
    return proc
  }
  const basic=invoke('--expect-sha256',pin.toUpperCase())
  assert.equal(basic.status,0)
  assert(!JSON.parse(basic.stdout).auditVerified)
  const full=invoke(audits,'--expect-sha256',pin)
  assert.equal(full.status,0)
  const result=JSON.parse(full.stdout)
  assert(result.manifestPinned&&result.auditVerified&&result.ok)
  for(const args of [[audits,'--expect-sha256','0'.repeat(64)],['--expect-sha256',secret],
    ['--expect-sha256'],['--expect-sha256',pin,'--expect-sha256',pin],['--unknown']]){
    const invalid=invoke(...args)
    assert.equal(invalid.status,2)
    assert.equal(invalid.stdout,'')
  }
  await rm(audit)
  const missing=invoke(audits)
  assert.equal(missing.status,1)
  assert.equal(JSON.parse(missing.stdout).audits.missing,1)
})
