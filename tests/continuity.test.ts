import {test,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {createCanvas} from '@napi-rs/canvas'
import {makeSequence} from '../scripts/registration-scenes.ts'
import {continuity,checkingPlacement} from '../src/continuity.ts'
import {bins,evaluate,finalFrame,homes,type Sample} from '../src/engine.ts'
import {auditPixels,auditSummary} from '../src/forensics.ts'
import {simulate} from '../src/scene.ts'
import {makeTake,pack,unpack,acceptedIndex,type Take} from '../src/archive.ts'
import {saveTake,readTake,exportIndex} from '../src/storage.ts'
import {createQAReport,measurements} from '../src/qa.ts'
import {triage} from '../src/batch.ts'
import {primaryCause} from '../src/insights.ts'

beforeEach(()=>{globalThis.indexedDB=new IDBFactory()})
const task={object:'red',bin:'blue'} as const
const steady={red:{...homes.red,x:bins.blue.x,y:bins.blue.y},green:homes.green}
const prefix=Array.from({length:12},(_,i)=>({t:i*100,...(i<6?homes:steady)}))
const result=evaluate(prefix,task,true)
const clean=(t:number)=>({t,...steady})
const lost=(t:number)=>({t,...steady,red:null})
const exit=(t:number)=>({t,...homes})
const check=(...extra:Sample[])=>continuity([...prefix,...extra],task,result)

test('live confirmation extends only a successful verdict and respects the transfer limit',()=>{
 assert.equal(checkingPlacement(result,result.at),true)
 assert.equal(checkingPlacement(result,result.at+749),true)
 assert.equal(checkingPlacement(result,result.at+750),false)
 assert.equal(checkingPlacement({...result,at:11900},11990),true)
 assert.equal(checkingPlacement({...result,at:11900},12000),false)
 assert.equal(checkingPlacement({...result,status:'block'},result.at),false)
 assert.equal(checkingPlacement({...result,status:'review'},result.at),false)
})

test('no late issue is inferred for an empty suffix, stable frames or an earlier hold',()=>{
 assert.equal(result.status,'ready')
 assert.equal(result.at,1100)
 assert.equal(check(),null)
 assert.equal(check(clean(1420),clean(1510)),null)
 assert.equal(continuity([...prefix,exit(1300)],task,{...result,status:'block'}),null)
})
test('an out-of-zone return is held after 200 ms even with a correct final image',()=>{
 const suffix=[exit(1230),exit(1341),exit(1430),clean(1500)]
 assert.deepEqual(evaluate([...prefix,...suffix],task,true),result)
 assert.equal(check(...suffix)?.kind,'exit')
 assert.equal(check(...suffix)?.severity,'discrepancy')
 assert.equal(check(...suffix)?.at,1230)
 assert.equal(check(...suffix)?.through,1430)
 assert.equal(check(exit(1230),exit(1429),clean(1500))?.severity,'inspect')
})
test('an unresolved last frame or a gap after settling cannot be dismissed',()=>{
 assert.equal(check(exit(1150))?.severity,'discrepancy')
 assert.equal(check(lost(1120))?.severity,'discrepancy')
 assert.equal(check(clean(1421))?.kind,'gap')
 assert.equal(check(clean(1421))?.severity,'discrepancy')
 assert.equal(check(lost(1200),clean(1300),exit(1400))?.at,1400)
})
test('visibility recovery at the threshold and two abnormal states do not reset the timer',()=>{
 assert.equal(check(lost(1200),lost(1500),clean(1799))?.severity,'inspect')
 assert.equal(check(lost(1200),lost(1500),clean(1800))?.severity,'discrepancy')
 assert.equal(check(exit(1200),lost(1400),clean(1500))?.severity,'discrepancy')
})
test('stationary placement must retain both footprint and position',()=>{
 assert.equal(check({...clean(1200),green:{...homes.green,x:.45}})?.kind,'movement')
 assert.equal(check({...clean(1200),red:{...steady.red,x:steady.red.x+.06}})?.kind,'movement')
 assert.equal(check({...clean(1200),red:{...steady.red,w:.03}})?.kind,'scale')
})
test('the interactive rendered example fools both endpoint rules for every task',()=>{
 const ctx=createCanvas(320,180).getContext('2d') as unknown as CanvasRenderingContext2D
 for(const object of ['red','green'] as const)for(const bin of ['blue','gold'] as const){
  const task={object,bin}
  const samples=simulate(ctx,'return',task)
  const result=evaluate(samples,task,true)
  assert.equal(result.status,'ready')
  assert.equal(finalFrame(samples.at(-1)!,task),true)
  const issue=continuity(samples,task,result)
  assert.equal(issue?.severity,'discrepancy')
  assert.ok(issue!.at>result.at)
 }
})
async function recording(condition:'Exit and return'|'Brief loss'|'Settled'){
 const {input,read}=await makeSequence('Fixed mat',task,condition)
 const take=makeTake({...input,origin:'video'})
 const report=await auditPixels(take,read)
 const pending={...take,audit:auditSummary(report)}
 const accepted:Take={...pending,review:'accepted',reviewedAt:new Date().toISOString(),note:'checked'}
 return {pending,accepted,report,read}
}
test('the JPEG audit and QA receipt retain a late hold, including against a stale approval',async()=>{
 const {pending,accepted,report}=await recording('Exit and return')
 assert.equal(report.level,'discrepancy')
 assert.equal(report.continuity?.recorded?.kind,'exit')
 assert.deepEqual(report.continuity?.recorded,report.continuity?.decoded)
 assert.equal(report.findings.filter(f=>f.severity==='discrepancy').length,1)
 assert.ok(report.findings.some(f=>f.severity==='inspect'&&f.reason.includes('probe')))
 assert.equal(pending.samples[report.focus].t,report.continuity?.decoded?.at)
 assert.equal(triage(pending),'hold')
 assert.equal(primaryCause(pending),'changed')
 await saveTake(pending)
 const stale:Take={...accepted,audit:{...accepted.audit!,level:'consistent'}}
 await assert.rejects(saveTake(stale),/after placement/)
 assert.throws(()=>acceptedIndex([stale]),/after placement/)
 assert.throws(()=>measurements(stale),/after placement/)
 // Legacy records remain readable so the operator can recover the original evidence.
 assert.equal((await unpack(await pack(stale))).id,stale.id)
 assert.equal((await readTake(pending.id)).review,'pending')
 const qa=await createQAReport()
 assert.equal(qa.rows[0].cause,'changed')
 assert.equal(qa.recorded.auditHolds,1)
 assert.equal(qa.eligibleIds.length,0)
})
test('a short recovered visibility loss requires a documented inspection',async()=>{
 const {pending,accepted,report}=await recording('Brief loss')
 assert.equal(report.level,'inspect')
 assert.equal(triage(pending),'inspect')
 await saveTake(pending)
 await assert.rejects(saveTake({...accepted,note:''}))
 await assert.rejects(saveTake({...accepted,audit:{...accepted.audit!,level:'consistent'}}),/after placement/)
 await saveTake(accepted)
 assert.equal((await exportIndex())[0].id,pending.id)
})
test('a late issue visible only in the saved frames is still held',async()=>{
 const {pending}=await recording('Settled')
 const {read}=await makeSequence('Fixed mat',task,'Second action')
 const report=await auditPixels(pending,read)
 assert.equal(report.continuity?.recorded,null)
 assert.equal(report.continuity?.decoded?.kind,'movement')
 assert.ok(report.findings.some(f=>f.reason.startsWith('Pixel replay')))
 assert.equal(report.level,'discrepancy')
})
