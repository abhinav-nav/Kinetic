import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Rehearsals } from '../server/rehearsal.ts'
import { ProjectError } from '../server/projects.ts'
import { exampleTakes, recheck, RecheckError } from '../server/recheck.ts'
import type { Take } from '../src/archive.ts'
import type { AuditReport } from '../src/forensics.ts'
import type { Project, Responses, Snapshot, User } from '../src/workspaceApi.ts'

type State = Pick<Snapshot,'items'|'events'> & {project:Project,user:User,expires:string}
type Start = State & {token:string}
const status = (code:number) => (e:unknown) => e instanceof ProjectError && e.status===code
const minute = 60_000

// Measure the real generated scenes once across these isolated service tests.
// No station, credentials, environment file, HTTP server or disk DB is involved.
let originals:Promise<Take[]>|undefined
const reports = new Map<string,Promise<AuditReport>>()
async function examples() {
  return structuredClone(await (originals ??= exampleTakes()))
}
async function audit(take:Take) {
  const source = (await examples()).find(t=>t.id===take.id)
  assert.deepEqual(take,source)
  if (!reports.has(take.id)) reports.set(take.id,recheck(take))
  return structuredClone(await reports.get(take.id)!)
}
function setup(t:TestContext, options:ConstructorParameters<typeof Rehearsals>[0]={}) {
  let now = Date.now()
  const service = new Rehearsals({now:()=>now,examples,audit,...options})
  const send = (action:string, body:unknown={}, token='') => service.handle(action,body,token)
  const start = async () => {
    const data = await send('start') as Start
    t.after(async()=>{ await send('logout',{},data.token).catch(()=>{}) })
    return data
  }
  const view = (token:string,action='status',body:unknown={}) => send(action,body,token) as Promise<State>
  const open = (token:string,id:string) => send('open',{id},token) as Promise<Responses['open']>
  return {send,start,view,open,now:()=>now,tick:(ms:number)=>{now+=ms}}
}

test('a real worker supplies three measured simulations and no persistent authority',async t=>{
  const {start,view,open,send,now}=setup(t)
  const result=await start()
  const {token,items,events,project,user,expires}=result
  assert.match(token,/^kd1_[a-zA-Z0-9_-]{43}$/)
  assert.equal(user.role,'reviewer')
  assert.equal(Date.parse(expires)-now(),15*minute)
  assert.equal(project.seeded,true)
  assert.deepEqual([project.total,project.pending],[3,3])
  assert.deepEqual(items.map(i=>i.hold),[false,true,true])
  assert.equal(events.filter(e=>e.action==='submitted').length,3)
  assert.ok(!('releases' in result))
  for(const [i,item] of items.entries()){
    const {take,report}=await open(token,item.id)
    assert.equal(take.scene,['clean','detour','return'][i])
    assert.ok(item.simulated && take.origin==='fixture' && take.command.source==='Local')
    assert.ok(!take.frames && !take.clock && !take.command.speech)
    assert.equal(take.id,item.takeId)
    const original=(await examples())[i]
    assert.deepEqual(take.samples,original.samples)
    assert.deepEqual(report,{...await audit(original),id:take.id})
  }
  // Returned objects and report arrays must not confer authority or mutate the cache.
  user.role='owner'
  const opened=await open(token,items[0].id)
  opened.report.frames.length=0
  const fresh=await view(token)
  assert.equal(fresh.user.role,'reviewer')
  assert.ok(!('token' in fresh))
  assert.ok((await open(token,items[0].id)).report.frames.length>0)
  assert.deepEqual(await send('logout',{},token),{ok:true})
  await assert.rejects(view(token),status(401))
  await assert.rejects(open(token,items[0].id),status(401))
})

test('only the sample allowlist and structured inputs reach the project service',async t=>{
  const {start,view,send}=setup(t)
  await assert.rejects(send('start',{role:'owner'}),status(400))
  await assert.rejects(send('start',{},'ks1_'+'a'.repeat(43)),status(401))
  const {token,items}=await start()
  const id=items[0].id
  for(const action of ['list','submit','seed','setup','invite','login','join','members','archive',
    'publish','bundle','manifest','projects','create','__proto__','constructor','other']){
    await assert.rejects(send(action,{},token),status(404))
  }
  for(const invalid of ['', 'kd1_'+'a'.repeat(43), 'ks1_'+token.slice(4)]){
    await assert.rejects(view(invalid),status(401))
  }
  for(const [action,body] of [
    ['open',{id,projectId:id}],['open',{id:'not-an-id'}],['status',null],
    ['claim',{id,version:0}],['release',{id,version:'1'}],
    ['decide',{id,version:1,verdict:'accept'}],
    ['decide',{id,version:1,verdict:'accepted',note:'untrusted'}],
    ['reset',{token}],['logout',{username:'owner'}],
  ] as const) await assert.rejects(send(action,body,token),status(400))
  assert.deepEqual((await view(token)).items,items)
})

test('claims, stale writes, approval blocks and generated notes use the Team review rules',async t=>{
  const {start,view,open}=setup(t)
  const {token,items,user}=await start()
  const act=(action:string,body:unknown)=>view(token,action,body)
  const id=items[0].id
  await assert.rejects(act('decide',{id,version:1,verdict:'accepted'}),status(409))
  const race=await Promise.allSettled([act('claim',{id,version:1}),act('claim',{id,version:1})])
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
  const stale=race.find(r=>r.status==='rejected')
  assert.ok(stale && status(409)(stale.reason))
  assert.equal((await open(token,id)).item.claim?.userId,user.id)
  await assert.rejects(act('release',{id,version:1}),status(409))
  const released=await act('release',{id,version:2})
  assert.equal(released.items[0].claim,null)
  assert.equal(released.items[0].version,3)
  await act('claim',{id,version:3})
  const accepted=await act('decide',{id,version:4,verdict:'accepted'})
  assert.equal(accepted.items[0].review,'accepted')
  assert.equal(accepted.items[0].reviewedBy,user.name)
  assert.match(accepted.items[0].note,/simulation/)
  assert.equal(accepted.project.pending,2)
  assert.equal(accepted.items[0].claim,null)
  assert.equal(accepted.events[0].action,'accepted')
  assert.ok(!('token' in accepted))
  await assert.rejects(act('claim',{id,version:5}),status(409))
  for (const {id} of items.slice(1)) {
    await act('claim',{id,version:1})
    await assert.rejects(act('decide',{id,version:2,verdict:'accepted'}),status(422))
    const excluded=await act('decide',{id,version:2,verdict:'excluded'})
    assert.equal(excluded.events[0].action,'excluded')
    assert.match((await open(token,id)).take.note,/simulation/)
  }
  assert.equal((await view(token)).project.pending,0)
})

test('concurrent sessions share only measurements and reset invalidates stale requests',async t=>{
  let generations=0, measurements=0
  const {start,view,open,tick}=setup(t,{
    examples:async()=>{generations++;return examples()},
    audit:async take=>{measurements++;return audit(take)}
  })
  const [a,b]=await Promise.all([start(),start()])
  assert.notEqual(a.user.id,b.user.id)
  assert.notEqual(a.project.id,b.project.id)
  assert.notEqual(a.token,b.token)
  assert.notEqual(a.items[0].takeId,b.items[0].takeId)
  const id=a.items[0].id
  await assert.rejects(open(b.token,id),status(404))
  await assert.rejects(view(b.token,'claim',{id,version:1}),status(404))
  await view(a.token,'claim',{id,version:1})
  await view(a.token,'decide',{id,version:2,verdict:'accepted'})
  await view(a.token,'claim',{id:a.items[1].id,version:1})
  tick(minute)
  const reset=await view(a.token,'reset')
  assert.deepEqual(reset.user,a.user)
  assert.equal(reset.expires,a.expires)
  assert.notEqual(reset.project.id,a.project.id)
  assert.equal(reset.project.pending,3)
  assert.ok(reset.items.every(i=>!i.claim && i.review==='pending' && i.version===1))
  assert.ok(!reset.events.some(e=>e.action==='accepted'))
  assert.ok(!('token' in reset))
  assert.ok(reset.items.every(i=>a.items.every(j=>j.id!==i.id && j.takeId!==i.takeId)))
  await assert.rejects(open(a.token,id),status(404))
  await assert.rejects(view(a.token,'decide',{id:a.items[1].id,version:2,verdict:'excluded'}),status(404))
  assert.deepEqual((await view(b.token)).items,b.items)
  assert.equal(generations,1)
  assert.equal(measurements,3)
})

test('claims expire at ten minutes and activity never extends the fifteen-minute deadline',async t=>{
  const {start,view,tick}=setup(t)
  const {token,items,expires}=await start()
  const id=items[0].id
  await view(token,'claim',{id,version:1})
  tick(10*minute)
  assert.equal((await view(token)).items[0].claim,null)
  await assert.rejects(view(token,'decide',{id,version:2,verdict:'accepted'}),status(409))
  tick(5*minute-1)
  assert.equal((await view(token,'reset')).expires,expires)
  tick(1)
  await assert.rejects(view(token),status(401))
  await assert.rejects(view(token,'reset'),status(401))
  const fresh=await start()
  assert.notEqual(fresh.token,token)
})

test('a full mutation budget still allows inspection and logout',async t=>{
  const {start,view,send}=setup(t)
  const {token,items:[{id}]}=await start()
  for(let version=1;version<=180;version++){
    await view(token,version%2?'claim':'release',{id,version})
  }
  await assert.rejects(view(token,'reset'),status(429))
  await assert.rejects(view(token,'claim',{id,version:181}),status(429))
  const current=await view(token)
  assert.equal(current.items[0].version,181)
  assert.equal(current.events.length,100)
  assert.deepEqual(await send('logout',{},token),{ok:true})
})

test('bounded starts, active sessions and expiration release capacity',async t=>{
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  let loads=0
  const {start,send,tick,view}=setup(t,{examples:async()=>{
    loads++
    await gate
    return examples()
  }})
  const pending=[start(),start()]
  await assert.rejects(start(),status(429))
  release()
  const active=await Promise.all(pending)
  assert.equal(loads,1)
  while(active.length<12) active.push(await start())
  await assert.rejects(start(),status(429))
  await send('logout',{},active[0].token)
  const replacement=await start()
  await send('logout',{},replacement.token)
  const last=await start()
  await send('logout',{},last.token)
  await assert.rejects(start(),status(429))
  tick(minute)
  await start()
  tick(15*minute)
  await start()
  await assert.rejects(view(active[1].token),status(401))
})

test('partial initialization, worker overload and expired initialization do not leak a session',async t=>{
  let attempts=0
  let rejectAudit=true
  const {start,tick}=setup(t,{
    examples:async()=>{
      attempts++
      if(attempts===1) throw new RecheckError('BUSY')
      const takes=await examples()
      if(attempts===2) takes[1].origin='camera'
      if(attempts===4) tick(15*minute)
      return takes
    },
    audit:async take=>{
      if(take.scene==='detour' && rejectAudit){
        rejectAudit=false
        throw Error('internal worker failure')
      }
      return audit(take)
    }
  })
  await assert.rejects(start(),status(429))
  await assert.rejects(start(),status(503))
  await assert.rejects(start(),status(503))
  await assert.rejects(start(),status(401))
  const fresh=await start()
  assert.equal(fresh.items.length,3)
  assert.equal(attempts,4)
})
