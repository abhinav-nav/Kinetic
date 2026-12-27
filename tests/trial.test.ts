import test from 'node:test'
import assert from 'node:assert/strict'
import {scopeTrial,readTicket,saveTicket,update,reserve,type Ledger} from '../server/trial.ts'
import ur5 from '../operator/cowork-ur5.json'
const state=():Ledger=>({version:1,actions:0,voice:0,visitors:{},jobs:{}})
const cfg={voice:'test-voice',general:'fake-test-only',salt:'fake-test-only',analyst:'fixed-agent',reviewer:{org_id:'test-org',workspace_id:'test-team',app_id:'test-app',version:1}}
test('Shared account cannot create or select any agent',()=>{
 const req={kind:'interview',episode:14,input:{mode:'chat',note:'Was this a return?'}}
 assert.deepEqual(scopeTrial(req,cfg),{...req,...cfg.reviewer})
 for(const field of ['org_id','app_id','workspace_id','version','key','baseUrl'])assert.throws(()=>scopeTrial({...req,[field]:'external'},cfg))
 const cow={kind:'cowork',metrics:ur5.metrics}
 assert.deepEqual(scopeTrial(cow,cfg),{...cow,agent:cfg.analyst})
 assert.throws(()=>scopeTrial({...cow,agent:'foreign'},cfg))
 assert.throws(()=>scopeTrial({kind:'provisionAnalyst'},cfg))
})
test('Exactly one reservation wins the final slot, even from different processes',async()=>{
 const start=state();start.voice=9;start.actions=29
 let data=start,rev=1
 const store={async read(){return {etag:String(rev),data:structuredClone(data)}},async write(d:Ledger,e:string){if(e!==String(rev))return false;rev++;data=d;return true}}
 for(const voice of [true,false]){
  const results=await Promise.allSettled(Array.from({length:8},(_,i)=>update((s,n)=>reserve(s,n,'u'+i,voice),store,()=>1798394400000)))
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
 }
 assert.equal(data.voice,10);assert.equal(data.actions,30)
})
test('Missing, paused and inconsistent stores fail closed',async()=>{
 for(const data of [null,{...state(),paused:true},{...state(),actions:-1}]){
  let called=false
  await assert.rejects(update(()=>{called=true},{async read(){return {etag:'1',data}},async write(){return true}}))
  assert(!called)
 }
})
test('Visitor cooldown and short-lived owner-bound dub handles',()=>{
 const s=state(),n=Date.now()
 reserve(s,n,'u',true)
 assert.throws(()=>reserve(s,n+100,'u',true))
 reserve(s,n,'u',false)
 assert.throws(()=>reserve(s,n+100,'u',false))
 const tok=saveTicket(s,n,'u','private-job','hi-IN')
 for(const [who,id,target] of [['other',tok,'hi-IN'],['u','private-job','hi-IN'],['u',tok,'bn-IN']])
  assert.throws(()=>readTicket(s,n,who,id,target))
 assert.equal(readTicket(s,n,'u',tok,'hi-IN'),'private-job')
 assert.throws(()=>readTicket(s,n+200,'u',tok,'hi-IN'))
 assert.throws(()=>readTicket(s,n+900001,'u',tok,'hi-IN'))
})

test('Expiry and ledger write failure block the caller before a paid action',async()=>{
 const {trialEnd}=await import('../server/trial.ts')
 const s=state()
 let writes=0
 const store={async read(){return {etag:'original',data:s}},async write(){writes++;throw Error('unavailable')}}
 await assert.rejects(update((s,n)=>reserve(s,n,'test',false),store,()=>trialEnd))
 assert.equal(writes,0)
 await assert.rejects(update((s,n)=>reserve(s,n,'test',false),store,()=>trialEnd-1))
 assert.equal(writes,1)
 assert.equal(s.actions,0)
})
