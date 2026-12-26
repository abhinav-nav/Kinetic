import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Projects} from '../server/projects.ts'
import {openStation} from '../server/team.ts'
import {makeTake,pack,unpack,type Take} from '../src/archive.ts'
import type {User,Project,Responses} from '../src/workspaceApi.ts'
import {makeSequence,type Extension} from '../scripts/registration-scenes.ts'
import {auditPixels} from '../src/forensics.ts'

const owner:User={name:'Marie',role:'owner',id:randomUUID()}
const reviewer:User={name:'Amina',role:'reviewer',id:randomUUID()}
const operator:User={name:'Luis',role:'operator',id:randomUUID()}
const peer:User={name:'Maya',role:'reviewer',id:randomUUID()}
function api(p:Projects){
 return <T extends keyof Responses>(user:User,action:T,body:unknown={})=>p.handle(action,body,()=>user) as Promise<Responses[T]>
}
async function create(p:Projects){
 const call=api(p)
 const {project}=await call(owner,'create',{name:'Bin sorting'})
 return {call,project,projectId:project.id}
}
// All files in this suite are generated in memory. Cases tagged video exercise
// the upload path in disposable test databases only.
async function syntheticVideo(condition:Extension='Settled'){
 const {input,read}=await makeSequence('Fixed mat',{object:'red',bin:'blue'},condition)
 const clock={startUTC:new Date().toISOString(),sourceTime:0,width:640,height:360}
 const take=makeTake({...input,clock,origin:'video'})
 const report=await auditPixels(take,read)
 return {take,report,bundle:await pack(take)}
}
test('a real worker seeds the project atomically and both late and early failures block approval',async t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const {call,projectId}=await create(new Projects(db))
 await assert.rejects(call(reviewer,'seed',{projectId}),/role/)
 const {ids}=await call(operator,'seed',{projectId})
 const {items,events}=await call(owner,'list',{projectId})
 assert.deepEqual(items.map(r=>r.id),ids)
 assert.deepEqual(items.map(r=>r.simulated),[true,true,true])
 assert.deepEqual(items.map(r=>r.hold),[false,true,true])
 assert.deepEqual(items.map(r=>r.finalFramePass),[true,true,true])
 assert.equal(events.filter(e=>e.action==='seeded').length,1)
 assert.equal((await call(owner,'projects')).projects[0].seeded,true)
 await assert.rejects(call(owner,'seed',{projectId}),/already/)
 for(const [i,id] of ids.entries()){
  const {item}=await call(reviewer,'claim',{id,version:1})
  const accept=()=>call(reviewer,'decide',{id,version:item.version,verdict:'accepted',note:'looks fine'})
  if(i===0)assert.equal((await accept()).item.review,'accepted')
  else{
   await assert.rejects(accept(),/held/)
   const {item:done}=await call(reviewer,'decide',{id,version:2,verdict:'excluded',note:'reviewed incident'})
   assert.equal(done.review,'excluded')
   await assert.rejects(call(owner,'claim',{id,version:3}),/queue changed/)
  }
 }
 await assert.rejects(call(owner,'publish',{projectId}),/Simulations/)
 assert.equal((await call(reviewer,'projects')).projects[0].pending,0)
 assert.throws(()=>db.exec('DELETE FROM kt_events'),/Immutable/)
})
test('versioned reviewer leases expire and transferred work cannot be signed off by a stale reviewer',async t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const {take,report,bundle}=await syntheticVideo('Brief loss')
 let now=Date.now()
 const {call,projectId}=await create(new Projects(db,{now:()=>now,audit:async()=>report}))
 const {ids:[id]}=await call(operator,'submit',{projectId,bundle})
 const initial=await call(peer,'open',{id})
 assert.equal(initial.take.id,take.id)
 assert.equal(initial.item.audit,'inspect')
 await assert.rejects(call(operator,'claim',{id,version:1}),/role/)
 await assert.rejects(call(reviewer,'decide',{id,version:1,verdict:'accepted'}),/Claim/)
 const attempts=await Promise.allSettled([reviewer,peer].map(u=>call(u,'claim',{id,version:1})))
 assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1)
 await assert.rejects(call(peer,'claim',{id,version:2}),/Another reviewer/)
 await assert.rejects(call(reviewer,'decide',{id,version:2,verdict:'accepted',note:' '}),/note/)
 now+=600001
 assert.equal((await call(peer,'open',{id})).item.claim,null)
 await assert.rejects(call(reviewer,'decide',{id,version:2,verdict:'excluded'}),/Claim/)
 await call(peer,'claim',{id,version:2})
 await assert.rejects(call(reviewer,'decide',{id,version:2,verdict:'excluded'}),/queue changed/)
 await call(peer,'release',{id,version:3})
 await call(owner,'claim',{id,version:4})
 const result=await call(owner,'decide',{id,version:5,verdict:'accepted',note:'Recovered in the next frame.'})
 assert.equal(result.item.claim,null)
 assert.equal(result.item.reviewedBy,owner.name)
})
test('a mismatched instruction holds a pixel-perfect submission even with an affirmative language check',async t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const {call,projectId}=await create(new Projects(db))
 const {take}=await syntheticVideo()
 const bundle=await pack({...take,command:{...take.command,source:'Sarvam',text:'Put green in gold.',
  evidence:['green','gold'],check:{choice:'supported',probabilities:{supported:1,contradicted:0,unclear:0},ms:20}}})
 const {ids:[id]}=await call(operator,'submit',{projectId,bundle})
 const {item,report}=await call(reviewer,'open',{id})
 assert.equal(report.replay.status,'ready')
 assert.equal(item.finalFramePass,true)
 assert.equal(item.hold,true)
 assert.match(item.reason,/Instruction check failed/)
 await call(reviewer,'claim',{id,version:1})
 await assert.rejects(call(reviewer,'decide',{id,version:2,verdict:'accepted',note:'Override'}),/Instruction check failed/)
 const decision=await call(reviewer,'decide',{id,version:2,verdict:'excluded',note:'Wrong instruction'})
 assert.equal(decision.item.review,'excluded')
 await assert.rejects(call(owner,'publish',{projectId}),/Approve/)
})
test('approved release survives restart and matches the individual evidence file',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'kinetic-restart-'))
 let service=openStation(dir)
 try{
  const {call,projectId}=await create(service.projects)
  const {bundle}=await syntheticVideo()
  const {ids:[id]}=await call(operator,'submit',{projectId,bundle})
  await assert.rejects(call(owner,'publish',{projectId}),/Approve/)
  await call(reviewer,'claim',{id,version:1})
  await call(reviewer,'decide',{id,version:2,verdict:'accepted',note:'private note'})
  await assert.rejects(call(reviewer,'publish',{projectId}),/role/)
  const {release}=await call(owner,'publish',{projectId})
  assert.equal(release.count,1)
  await assert.rejects(call(owner,'publish',{projectId}),/already frozen/)
  assert.throws(()=>service.db.exec("UPDATE kt_releases SET payload='{}'"),/Immutable/)
  service.db.close()
  service=openStation(dir)
  const reopened=api(service.projects)
  const {manifest}=await reopened(peer,'manifest',{id:release.id}) as {manifest:{sha256:string,rows:{evidenceSha256:string}[]}}
  const {sha256,...payload}=manifest
  assert.equal(createHash('sha256').update(JSON.stringify(payload)).digest('hex'),sha256)
  assert.equal(sha256,release.sha256)
  assert.doesNotMatch(JSON.stringify(manifest),/private note|data:image|Marie|Amina/)
  const archive=(await reopened(owner,'bundle',{id})).bundle
  assert.equal(JSON.parse(archive).sha256,manifest.rows[0].evidenceSha256)
  assert.equal((await unpack(archive)).review,'accepted')
  const snapshot=await reopened(operator,'list',{projectId})
  assert.deepEqual(snapshot.releases,[release])
  assert.deepEqual(snapshot.events.map(r=>r.action),['frozen','accepted','claimed','submitted','created'])
  assert.doesNotMatch(JSON.stringify(snapshot),/data:image/)
 }finally{service.db.close();rmSync(dir,{recursive:true,force:true})}
})
test('project intake recomputes the audit, rejects duplicates and never trusts an imported approval',async t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const {take,report,bundle}=await syntheticVideo('Exit and return')
 const {call,projectId}=await create(new Projects(db,{audit:async row=>({...report,id:row.id})}))
 const forged=await pack({...take,audit:{version:'visual-audit-1',level:'consistent',drift95:0,conflicts:0,stable:4,total:4},
  review:'accepted',reviewedAt:new Date().toISOString(),note:'unchecked'})
 const {ids:[id]}=await call(owner,'submit',{projectId,bundle:forged})
 const {item,take:stored}=await call(peer,'open',{id})
 assert.equal(item.audit,'discrepancy')
 assert.equal(item.review,'pending')
 assert.equal(item.hold,true)
 assert.equal(stored.note,'')
 await assert.rejects(call(operator,'submit',{projectId,bundle:bundle.replace('blue','gold')}),/checksum/)
 await assert.rejects(call(operator,'submit',{projectId,bundle:await pack({...take,id:randomUUID()})}),/already contains/)
 await assert.rejects(call(reviewer,'create',{name:'Another'}),/role/)
 await assert.rejects(call(owner,'create',{name:'BIN SORTING'}),/already/)
 await assert.rejects(call(owner,'open',{id:randomUUID()}),/unavailable/)
 assert.equal((await call(peer,'list',{projectId})).items.length,1)
})
test('failed seed and revoked session during a worker job leave no rows or audit events',async t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const {take,report,bundle}=await syntheticVideo()
 const p=new Projects(db,{audit:async()=>report,examples:async()=>[take,take]})
 const {call,projectId}=await create(p)
 await assert.rejects(call(owner,'seed',{projectId}),/already contains/)
 const [project]= (await call(owner,'projects')).projects
 assert.equal(project.seeded,false)
 let accessCount=0
 await assert.rejects(p.handle('submit',{projectId,bundle},()=>{
  if(++accessCount>2)throw Error('Session revoked')
  return operator
 }),/Session revoked/)
 const empty=await call(owner,'list',{projectId})
 assert.equal(empty.items.length,0)
 assert.equal(empty.events.length,1)
})
test('storage damage blocks read and prevents approval',async t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const {report,bundle}=await syntheticVideo()
 const {call,projectId}=await create(new Projects(db,{audit:async()=>report}))
 const {ids:[id]}=await call(operator,'submit',{projectId,bundle})
 await call(reviewer,'claim',{id,version:1})
 assert.throws(()=>db.exec("UPDATE kt_pixels SET report='{}'"),/Immutable/)
 db.exec("DROP TRIGGER kt_pixels_UPDATE; UPDATE kt_pixels SET report='{}'")
 await assert.rejects(call(peer,'open',{id}),/failed validation/)
 await assert.rejects(call(reviewer,'decide',{id,version:2,verdict:'accepted'}),/failed validation/)
})
