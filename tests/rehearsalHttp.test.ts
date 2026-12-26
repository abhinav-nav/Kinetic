import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {existsSync,mkdtempSync,rmSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import {evaluate} from '../src/engine.ts'
import {auditSummary} from '../src/forensics.ts'
import type {User,Project,Item,Event,Responses} from '../src/workspaceApi.ts'

type Sample={user:User,project:Project,items:Item[],events:Event[],expires:string}
type Started=Sample&{token:string}
type HeadersForTest={origin?:string|null,type?:string}

// Start the real gateway with an empty working directory. Only the local
// executable path and ephemeral port reach the child. Never use an existing
// server, inherited station directory, .env file or external API.
async function station(t:TestContext){
 const root=mkdtempSync(resolve(tmpdir(),'kinetic-rehearsal-'))
 const slot=createServer()
 slot.listen(0,'127.0.0.1')
 await once(slot,'listening')
 const address=slot.address()
 if(!address||typeof address==='string')throw Error('Expected a loopback address')
 const port=address.port,base='http://127.0.0.1:'+port
 await new Promise<void>(done=>slot.close(()=>done()))
 const child=spawn(process.execPath,['--import',import.meta.resolve('tsx'),resolve('server/start.ts')],{
  cwd:root,env:{PORT:String(port),PATH:process.env.PATH},stdio:['ignore','pipe','ignore']
 })
 const closed=once(child,'close')
 t.after(async()=>{
  try{
   if(child.exitCode===null&&child.signalCode===null)child.kill()
   await closed
  }finally{rmSync(root,{recursive:true,force:true})}
 })
 const [startup]=await Promise.race([
  once(child.stdout,'data',{signal:AbortSignal.timeout(15000)}),
  closed.then(()=>{throw Error('Isolated station exited before startup.')})
 ])
 assert(String(startup).includes(base+'/'),'Expected our own isolated station')
 const status=await fetch(base+'/api/status',{redirect:'error',signal:AbortSignal.timeout(5000)})
 assert.equal(status.status,200)
 const health=await status.json()
 assert.equal(health.edition,'station')
 assert.equal(health.configured,false)
 assert.equal(health.usage,0)

 const privateValues:string[]=[]
 async function post<T=unknown>(action:string,body:unknown={},token='',expected:number|number[]=200,
   {origin=base,type='application/json'}:HeadersForTest={}):Promise<T>{
  const response=await fetch(base+'/api/team/'+action,{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
   headers:{...(origin===null?{}:{Origin:origin}),'Content-Type':type,...(token?{Authorization:'Bearer '+token}:{})},
   body:JSON.stringify(body)
  })
  const text=await response.text()
  // Avoid logging tokens, recordings or server responses on assertion failure.
  assert((Array.isArray(expected)?expected:[expected]).includes(response.status),
   action+' returned HTTP '+response.status+', expected '+expected)
  assert.equal(response.headers.get('Cache-Control'),'no-store')
  assert.equal(response.headers.has('Set-Cookie'),false)
  assert.equal(response.headers.has('Access-Control-Allow-Origin'),false)
  assert(!token||!text.includes(token),'Response echoed an authorization token')
  if(action.startsWith('sample/')){
   assert(!privateValues.some(value=>text.includes(value)),'Private station data in a sample response')
   assert(!text.includes('data:image/'),'Samples must only use the built-in replay scenes')
  }
  const data=JSON.parse(text)
  if(response.status!==200){
   assert.deepEqual(Object.keys(data),['error'])
   assert.equal(typeof data.error,'string')
  }
  return data
 }
 const snapshot=(token:string,action='status',body:unknown={})=>post<Sample>('sample/'+action,body,token)
 const start=async()=>{
  const {token,...sample}=await post<Started>('sample/start')
  assert(typeof token==='string'&&/^kd1_[A-Za-z0-9_-]+$/.test(token),'Expected a dedicated sample token')
  checkFresh(sample)
  return {token,sample}
 }
 const storage=resolve(root,'.runtime/team')
 return {post,start,snapshot,privateValues,storage,base,otherOrigin:'http://localhost:'+port}
}

function checkFresh(s:Sample){
 assert.deepEqual(Object.keys(s).sort(),['events','expires','items','project','user'])
 assert.equal(s.user.role,'reviewer')
 assert.equal(new Date(s.expires).toISOString(),s.expires)
 assert(Date.parse(s.expires)>Date.now())
 assert.equal(s.project.total,3)
 assert.equal(s.project.pending,3)
 assert.equal(s.items.length,3)
 assert.equal(new Set(s.items.map(i=>i.id)).size,3)
 assert.equal(s.items.filter(i=>i.hold).length,2)
 assert(s.items.every(i=>i.projectId===s.project.id&&i.simulated&&i.origin==='fixture'&&i.review==='pending'&&!i.claim))
 assert(s.events.length>0)
}
function item(s:Sample,id:string){
 const found=s.items.find(i=>i.id===id)
 assert(found,'Expected an item in the current sample')
 return found
}

test('no-signup HTTP rehearsal enforces the two pixel holds, review leases and reset without opening station storage',async t=>{
 const {post,start,snapshot,storage,base,otherOrigin}=await station(t)
 assert(!existsSync(storage))
 const get=await fetch(base+'/api/team/sample/start',{redirect:'error',signal:AbortSignal.timeout(5000)})
 assert.equal(get.status,404)
 await get.body?.cancel()
 await post('sample/start',{},'',403,{origin:otherOrigin})
 await post('sample/start',{},'',403,{origin:null})
 await post('sample/start',{},'',403,{type:'text/plain'})
 await post('sample/start',{projectId:randomUUID()},'',400)
 await post('sample/start',{padding:'x'.repeat(1024)},'',413)
 for(const action of ['status','open','claim','release','decide','reset','logout']){
  await post('sample/'+action,{},'',401)
 }
 const {token,sample}=await start()
 assert.deepEqual(await snapshot(token),sample)
 await post('sample/start',{},token,401)
 await post('sample/reset',{},token,403,{origin:otherOrigin})
 for(const action of ['setup','login','join','invite','members','revoke','projects','create','list','seed',
  'submit','bundle','publish','manifest','archive','other']){
  await post('sample/'+action,{},token,404)
 }
 const scenes=new Set<string>()
 let current=sample
 for(const entry of sample.items){
  const {id}=entry
  const opened=await post<Responses['open']>('sample/open',{id},token)
  const {take,report}=opened
  assert.deepEqual(opened.item,entry)
  assert.equal(take.id,entry.takeId)
  assert.equal(take.origin,'fixture')
  assert.equal(take.frames,undefined)
  assert(take.scene)
  scenes.add(take.scene)
  assert.equal(report.source,'fixture')
  assert.equal(report.id,take.id)
  assert.equal(report.frames.length,take.samples.length)
  assert.deepEqual(auditSummary(report),take.audit)
  assert.deepEqual(report.reference,evaluate(take.samples,take.command.task,true))
  assert.deepEqual(report.replay,evaluate(report.frames.map(f=>f.sample),take.command.task,true))
  // All three final pictures look successful. Only one entire trace is eligible.
  assert.equal(entry.finalFramePass,true)
  assert.equal(entry.hold,take.scene!=='clean')
  if(take.scene==='detour')assert.equal(report.replay.status,'block')
  if(take.scene==='return'){
   assert.equal(report.replay.status,'ready')
   assert.equal(report.continuity?.decoded?.severity,'discrepancy')
  }
  const initial={id,version:entry.version}
  await post('sample/decide',{...initial,verdict:'accepted'},token,409)
  current=await snapshot(token,'claim',initial)
  assert.equal(item(current,id).claim?.userId,sample.user.id)
  await post('sample/claim',initial,token,409)
  const claimed={id,version:item(current,id).version}
  current=await snapshot(token,'release',claimed)
  assert.equal(item(current,id).claim,null)
  current=await snapshot(token,'claim',{id,version:item(current,id).version})
  const decision={id,version:item(current,id).version,verdict:entry.hold?'excluded':'accepted'}
  await post('sample/decide',{...decision,note:'No free text in a sample'},token,400)
  if(entry.hold)await post('sample/decide',{...decision,verdict:'accepted'},token,422)
  current=await snapshot(token,'decide',decision)
  assert.equal(item(current,id).review,decision.verdict)
  assert.equal(item(current,id).claim,null)
  assert.equal(item(current,id).reviewedBy,sample.user.name)
  assert.equal(current.project.pending,3-scenes.size)
  const reviewed=await post<Responses['open']>('sample/open',{id},token)
  assert.equal(reviewed.take.review,decision.verdict)
  assert.deepEqual(reviewed.report,report)
 }
 assert.deepEqual(scenes,new Set(['clean','detour','return']))
 assert.equal(current.events.filter(e=>e.action==='accepted').length,1)
 assert.equal(current.events.filter(e=>e.action==='excluded').length,2)
 const reset=await snapshot(token,'reset')
 checkFresh(reset)
 assert.deepEqual(reset.user,sample.user)
 assert.equal(reset.expires,sample.expires)
 assert.notEqual(reset.project.id,sample.project.id)
 assert.deepEqual(await snapshot(token),reset)
 await post('sample/open',{id:sample.items[0].id},token,404)
 assert(!existsSync(storage),'Sample requests must not create a Team database')
 // An active guest cannot set up the first owner, even with a valid form.
 await post('setup',{name:'Test owner',password:randomUUID()},token,[401,403])
 assert.deepEqual(await post('sample/logout',{},token),{ok:true})
 await post('sample/status',{},token,401)
 await post('sample/open',{id:reset.items[0].id},token,401)
 const persistent=await post<Responses['status']>('status')
 assert.equal(persistent.initialized,false)
 assert.equal(persistent.user,null)
 assert(!existsSync(storage),'Rejected guest access and first-run status must leave storage untouched')
})

test('two HTTP rehearsals are isolated from one another and from an existing owner and private project',async t=>{
 const {post,start,snapshot,storage,privateValues}=await station(t)
 const password=randomUUID()
 const owner=await post<Responses['setup']>('setup',{name:'Owner '+randomUUID(),password})
 const {project}=await post<Responses['create']>('create',{name:'Project '+randomUUID()},owner.token)
 const projectBody={projectId:project.id}
 const {ids}=await post<Responses['seed']>('seed',projectBody,owner.token)
 const before=await post<Responses['list']>('list',projectBody,owner.token)
 assert(existsSync(resolve(storage,'workspace.sqlite')))
 privateValues.push(password,owner.token,owner.user.id,owner.user.name,project.id,project.name,...ids,...before.items.map(i=>i.takeId))
 await post('sample/start',{},owner.token,401)
 await post('sample/status',{},owner.token,401)
 const [a,b]=await Promise.all([start(),start()])
 assert(a.token!==b.token)
 assert.notEqual(a.sample.user.id,b.sample.user.id)
 assert.notEqual(a.sample.project.id,b.sample.project.id)
 assert(!a.sample.items.some(i=>b.sample.items.some(j=>i.id===j.id||i.takeId===j.takeId)))
 const first=a.sample.items[0]
 await post('sample/open',{id:ids[0]},a.token,404)
 await post('sample/open',{id:first.id},b.token,404)
 await post('sample/claim',{id:first.id,version:first.version},b.token,404)
 await post('sample/open',{id:first.id},owner.token,401)
 for(const [action,body] of Object.entries({
  status:{},projects:{},members:{},list:projectBody,open:{id:ids[0]},bundle:{id:ids[0]},
  claim:{id:ids[0],version:1},create:{name:'Isolated'},publish:projectBody,
  invite:{role:'reviewer'},login:{name:owner.user.name,password},logout:{},submit:{},archive:{}
 })){
  await post(action,body,a.token,[401,403])
 }
 const claimed=await snapshot(a.token,'claim',{id:first.id,version:first.version})
 assert.equal(item(claimed,first.id).claim?.userId,a.sample.user.id)
 assert.deepEqual(await snapshot(b.token),b.sample)
 await post('sample/logout',{},a.token)
 await post('sample/status',{},a.token,401)
 await post('sample/reset',{},a.token,401)
 assert.deepEqual(await snapshot(b.token),b.sample)
 await post('sample/logout',{},b.token)
 assert.deepEqual((await post<Responses['status']>('status',{},owner.token)).user,owner.user)
 assert.deepEqual((await post<Responses['projects']>('projects',{},owner.token)).projects.map(p=>p.id),[project.id])
 assert.deepEqual(await post('list',projectBody,owner.token),before)
 const {members}=await post<Responses['members']>('members',{},owner.token)
 assert.deepEqual(members.map(m=>m.id),[owner.user.id])
 await post('logout',{},owner.token)
})
