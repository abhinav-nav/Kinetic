import {test,before,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {z} from 'zod'
import {ProjectError,Projects} from '../server/projects.ts'
import {demoHashes} from '../server/demoClips.ts'
import {digest,evidenceDigest,makeTake,pack,validate,type Take} from '../src/archive.ts'
import {auditPixels,type AuditReport} from '../src/forensics.ts'
import {policy} from '../src/engine.ts'
import type {User,Responses} from '../src/workspaceApi.ts'
import {makeSequence} from '../scripts/registration-scenes.ts'

const owner:User={id:randomUUID(),name:'Fixture owner',role:'owner'}
const operator:User={id:randomUUID(),name:'Fixture operator',role:'operator'}
const reviewer:User={id:randomUUID(),name:'Fixture reviewer',role:'reviewer'}
const batchId=randomUUID()
const clock={startUTC:'2026-12-25T12:00:00.000Z',sourceTime:0,width:640,height:360}
const denied=(status:number)=>(err:unknown)=>err instanceof ProjectError&&err.status===status
let a:Take,b:Take
const reports=new Map<string,AuditReport>()
before(async()=>{
  // These frames come entirely from the synthetic registration scene generator.
  const rows:Take[]=[]
  for(const condition of ['Fixed mat','Two-pixel jitter'] as const){
    const {input,read}=await makeSequence(condition,{object:'red',bin:'blue'},'Settled')
    const batch={id:batchId,item:rows.length+1,total:3,durationMs:input.samples.at(-1)!.t,
      sha256:await digest(input.frames!.join('\n'))}
    const take=makeTake({...input,batch,clock,origin:'test'})
    reports.set(take.frames!.at(-1)!,await auditPixels(take,read))
    rows.push(take)
  }
  ;[a,b]=rows
})
async function audited(t:Take){
  const report=reports.get(t.frames!.at(-1)!)!
  return {...report,id:t.id,source:t.origin}
}
function api(p:Projects){
  return <K extends keyof Responses>(action:K,body:unknown,user=operator)=>
    p.handle(action,body,()=>user) as Promise<Responses[K]>
}
async function setup(t:TestContext,options:ConstructorParameters<typeof Projects>[1]={audit:audited}){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const projects=new Projects(db,options)
  const call=api(projects)
  const {project:{id:projectId}}=await call('create',{name:'Synthetic batch'},owner)
  const request=async (take:Take=a)=>({projectId,batchId,confirm:true,bundle:await pack(take)})
  const list=()=>call('list',{projectId})
  return {db,projects,call,projectId,request,list}
}
async function reseal(take:unknown){
  const payload={version:policy.version,take}
  return JSON.stringify({...payload,sha256:await digest(JSON.stringify(payload))})
}

test('worker verifies only a new transfer and local decisions never become team decisions',async t=>{
  const {call,request,list,projectId}=await setup(t,{}) // Use the production pixel worker.
  const submitted={...a,review:'accepted' as const,reviewedAt:a.created,note:'Local only',
    audit:{version:'visual-audit-1' as const,level:'discrepancy' as const,drift95:1,conflicts:4,stable:0,total:4}}
  const {state,item}=await call('transfer',await request(submitted))
  assert.equal(state,'created')
  assert.equal(item.review,'pending')
  assert.equal(item.reviewedAt,null)
  assert.equal(item.note,'')
  assert.equal(item.simulated,true)
  assert.equal(item.submittedBy,operator.name)
  assert.equal(item.captureSha256,await evidenceDigest(validate(a)))
  assert.ok(!('_batch' in item))
  const {take,report}=await call('open',{id:item.id})
  assert.deepEqual(take.batch,a.batch)
  assert.equal(take.note,'')
  assert.equal(item.audit,report.level)
  assert.notEqual(item.audit,'discrepancy')
  const {item:claimed}=await call('claim',{id:item.id,version:1},reviewer)
  assert.deepEqual(await call('transfer',await request(),owner),{state:'present',item:claimed})
  const {item:done}=await call('decide',{id:item.id,version:2,verdict:'excluded',note:'Team only'},reviewer)
  assert.deepEqual(await call('transfer',await request(submitted)),{state:'present',item:done})
  const snapshot=await list()
  assert.deepEqual(snapshot.items,[done])
  assert.equal(snapshot.events.filter(e=>e.action==='submitted').length,1)
  assert.doesNotMatch(JSON.stringify(snapshot),/_batch|Local only|data:image|frames/)
  await assert.rejects(call('submit',{projectId,bundle:await pack(a)}),denied(409))
})

test('changed content, re-keyed frames, reused source hash or batch position never overwrite',async t=>{
  let measured=0
  const {call,request,list}=await setup(t,{audit:async row=>{measured++;return audited(row)}})
  const first=await call('transfer',await request())
  const original=await list()
  for(const incoming of [
    {...a,command:{...a.command,text:'Move green instead of red to blue'}},
    {...a,clock:{...clock,width:1280}},
    {...a,id:randomUUID(),batch:{...b.batch!}},
    {...b,batch:{...b.batch!,item:a.batch!.item}},
    {...b,batch:{...b.batch!,sha256:a.batch!.sha256}},
    {...b,batch:{...b.batch!,total:4}},
  ]){
    assert.deepEqual(await call('transfer',await request(incoming)),{state:'conflict',item:first.item})
  }
  assert.equal(measured,1)
  assert.deepEqual(await list(),original)
  assert.equal((await call('transfer',await request(b))).state,'created')
  const {project}=await call('create',{name:'Separate project'},owner)
  assert.equal((await call('transfer',{...await request(),projectId:project.id})).state,'created')
  assert.equal(measured,3)
})

test('strict consent, access, checksum, canonical fields, clock and batch provenance precede pixel work',async t=>{
  let measured=0
  const {call,request,list}=await setup(t,{audit:async row=>{measured++;return audited(row)}})
  const valid=await request()
  const {confirm,...missing}=valid
  await assert.rejects(call('transfer',valid,reviewer),denied(403))
  for(const body of [missing,{...valid,confirm:false},{...valid,extra:true},{...valid,batchId:'other'}]){
    await assert.rejects(call('transfer',body),z.ZodError)
  }
  await assert.rejects(call('transfer',{...valid,batchId:randomUUID()}),denied(422))
  await assert.rejects(call('transfer',{...valid,projectId:randomUUID()}),denied(404))
  for(const bundle of [
    valid.bundle.replace('red to blue','green to gold'),
    await pack({...a,batch:undefined}),
    await reseal({...a,clock:undefined}),
    await reseal({...a,clock:{...clock,sourceTime:2}}),
    await reseal({...a,command:{...a.command,unexpected:true}}),
    await reseal({...a,batch:{...a.batch!,item:4}}),
    await pack({...a,origin:'video',command:{...a.command,source:'Fixture'}}),
    await pack({...a,origin:'video',batch:{...a.batch!,sha256:[...demoHashes()][0]}}),
  ]) await assert.rejects(call('transfer',{...valid,bundle}),denied(422))
  assert.equal(measured,0)
  assert.equal((await list()).items.length,0)
})

test('revocation after a worker, worker failures and aborted SQL writes leave no partial records',async t=>{
  let user=operator
  let attempt=0
  const {db,projects,call,request,list}=await setup(t,{audit:async row=>{
    attempt++
    if(attempt===1)user=reviewer
    if(attempt===2)throw Error('interrupted worker')
    return audited(row)
  }})
  const req=await request()
  await assert.rejects(projects.handle('transfer',req,()=>user),denied(403))
  await assert.rejects(call('transfer',req),denied(422))
  db.exec(`CREATE TRIGGER stop_before_event BEFORE INSERT ON kt_events WHEN NEW.action='submitted'
    BEGIN SELECT RAISE(ABORT,'interrupted write'); END;`)
  await assert.rejects(call('transfer',req),/interrupted write/)
  db.exec('DROP TRIGGER stop_before_event')
  assert.equal((await list()).items.length,0)
  assert.equal((await list()).events.length,1)
  assert.equal(db.prepare('SELECT count(*) n FROM kt_pixels').get()!.n,0)
  assert.equal((await call('transfer',req)).state,'created')
})

test('simultaneous connections and a restart after a lost response produce one item and event',async t=>{
  const root=mkdtempSync(join(tmpdir(),'kinetic-batch-race-'))
  const file=join(root,'temporary.sqlite')
  const dbs:DatabaseSync[]=[]
  t.after(()=>{
    for(const db of dbs)db.close()
    rmSync(root,{recursive:true,force:true})
  })
  let arrivals=0,release!:()=>void
  const barrier=new Promise<void>(resolve=>{release=resolve})
  function connect(){
    const db=new DatabaseSync(file)
    dbs.push(db)
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000')
    return api(new Projects(db,{audit:async row=>{
      if(++arrivals===2)release()
      await barrier
      return audited(row)
    }}))
  }
  const one=connect(),two=connect()
  const {project:{id:projectId}}=await one('create',{name:'Retry'},owner)
  const req={projectId,batchId,confirm:true,bundle:await pack(a)}
  const results=await Promise.all([one('transfer',req),two('transfer',req)])
  assert.deepEqual(results.map(r=>r.state).sort(),['created','present'])
  assert.deepEqual(results[0].item,results[1].item)
  for(const db of dbs.splice(0))db.close()
  const restarted=connect()
  assert.deepEqual(await restarted('transfer',req),{state:'present',item:results[0].item})
  assert.equal(arrivals,2)
  const {items,events}=await restarted('list',{projectId})
  assert.equal(items.length,1)
  assert.equal(events.filter(e=>e.action==='submitted').length,1)
})

test('classic submissions, legacy records and simulation labels survive transfer retries',async t=>{
  const {call,request,projectId,db}=await setup(t)
  const {ids:[id]}=await call('submit',{projectId,bundle:await pack(a)})
  db.prepare("UPDATE kt_items SET data=json_remove(data,'$._batch','$.captureSha256') WHERE id=?").run(id)
  const match=await call('transfer',await request())
  assert.equal(match.state,'present')
  assert.equal(match.item.simulated,true)
  assert.equal(match.item.id,id)
  assert.equal((await call('transfer',await request({...b,batch:{...b.batch!,item:1}}))).state,'conflict')
  const changed=await request({...b,command:{...b.command,text:'green to gold'}})
  const created=await call('transfer',changed)
  assert.equal(created.state,'created')
  assert.equal(created.item.hold,true)
  assert.match(created.item.reason,/Instruction check/)
  db.prepare("UPDATE kt_items SET data=json_set(data,'$.captureSha256','invalid') WHERE id=?").run(id)
  await assert.rejects(call('transfer',await request()),denied(409))
})

test('racing transfers for one batch position cannot insert different recordings',async t=>{
  let wake!:()=>void,waiting=0
  const both=new Promise<void>(resolve=>{wake=resolve})
  const {call,request,list}=await setup(t,{audit:async row=>{
    if(++waiting===2)wake()
    await both
    return audited(row)
  }})
  // The two submissions have independent IDs, frame sequences and source
  // hashes. The shared batch position must still be protected at commit.
  const requests=await Promise.all([request(a),request({...b,batch:{...b.batch!,item:1}})])
  const results=await Promise.all(requests.map(body=>call('transfer',body)))
  assert.deepEqual(results.map(r=>r.state).sort(),['conflict','created'])
  assert.deepEqual(results[0].item,results[1].item)
  const {items,events}=await list()
  assert.equal(items.length,1)
  assert.equal(events.filter(e=>e.action==='submitted').length,1)
  assert.ok(!('_batch' in items[0]))
})
