import test from 'node:test'
import assert from 'node:assert/strict'
import {createCanvas} from '@napi-rs/canvas'
import {makeSequence} from '../scripts/registration-scenes.ts'
import {continuity} from '../src/continuity.ts'
import type {Task} from '../src/domain.ts'
import {bins,evaluate,finalFrame,homes,policy,type Sample} from '../src/engine.ts'
import {auditPixels} from '../src/forensics.ts'
import {simulate,type Scene} from '../src/scene.ts'
import {taskFit} from '../src/taskFit.ts'

const choices:Task[]=[{object:'red',bin:'blue'},{object:'red',bin:'gold'},
 {object:'green',bin:'blue'},{object:'green',bin:'gold'}]
const submitted=choices[0]
function render(scene:Scene,task=submitted){
 const ctx=createCanvas(320,180).getContext('2d') as unknown as CanvasRenderingContext2D
 return simulate(ctx,scene,task)
}
function uncertain(recorded:Sample[],decoded=recorded){
 const result=taskFit(recorded,decoded,submitted)
 assert.equal(result.kind,'uncertain')
 assert.equal(result.rows.length,4)
 assert(result.rows.every(row=>!row.fit&&Number.isSafeInteger(row.at)&&row.at>=0&&row.reason.length>0))
 return result.rows[0]
}

test('independent JPEG audit identifies all four movements against all sixteen submissions without relabeling',async()=>{
 for(const actual of choices){
  const {input,read}=await makeSequence('Fixed mat',actual,'Settled')
  const report=await auditPixels(input,read)
  const decoded=report.frames.map(f=>f.sample)
  const before=structuredClone({samples:input.samples,decoded,command:input.command})
  for(const command of choices){
   const result=taskFit(input.samples,decoded,command)
   assert.equal(result.kind,actual===command?'submitted':'alternative')
   assert.equal(result.rows.length,4)
   assert.deepEqual(result.rows.filter(r=>r.submitted),[result.rows[0]])
   assert.deepEqual(result.rows[0].task,command)
   const all=new Set(result.rows.map(r=>JSON.stringify(r.task)))
   assert.deepEqual(all,new Set(choices.map(t=>JSON.stringify(t))))
   assert.deepEqual(result.rows.filter(r=>r.fit).map(r=>r.task),[actual])
   assert.equal(result.rows.find(r=>r.fit)?.at,Math.max(input.result.at,report.replay.at))
   assert(result.rows.every(r=>r.reason.length>0&&r.reason.length<=24&&input.samples.some(s=>s.t===r.at)))
  }
  assert.deepEqual({samples:input.samples,decoded,command:input.command},before)
 }
})

test('rendered wrong-bin and wrong-block transfers distinguish a unique alternative from a failed attempt',()=>{
 const wrong=render('wrongBin')
 const result=taskFit(wrong,structuredClone(wrong),submitted)
 assert.equal(result.kind,'alternative')
 assert.equal(result.rows[0].at,evaluate(wrong,submitted,true).onset)
 assert.deepEqual(result.rows.find(r=>r.fit)?.task,choices[1])
 const green=render('clean',choices[3])
 const correction=taskFit(green,green,submitted)
 assert.equal(correction.kind,'alternative')
 assert.deepEqual(correction.rows.find(r=>r.fit)?.task,choices[3])
 assert.equal(correction.rows[0].at,evaluate(green,submitted,true).onset)
})

test('a correct last image cannot erase a detour or a sustained exit after the placement verdict',()=>{
 for(const scene of ['detour','return','double'] as const){
  const samples=render(scene)
  const decision=evaluate(samples,submitted,true)
  const result=taskFit(samples,structuredClone(samples),submitted)
  assert(finalFrame(samples.at(-1)!,submitted))
  assert.equal(result.kind,'none',scene)
  assert(result.rows.every(r=>!r.fit))
  if(scene==='return'){
   assert.equal(decision.status,'ready')
   assert.equal(result.rows[0].at,continuity(samples,submitted,decision)?.at)
   assert(result.rows[0].at>decision.at)
  }else assert.equal(result.rows[0].at,decision.onset)
 }
})

test('brief interruptions, incomplete starts, missing boxes, invalid clocks and gaps anywhere prevent a fit',()=>{
 const samples=render('clean')
 uncertain([])
 uncertain(samples,[])
 uncertain(samples.slice(0,4))
 uncertain(samples.slice(0,29))
 uncertain(render('occluded'))
 uncertain(samples,samples.slice(0,-1))
 for(const index of [5,54]){
  const missing=structuredClone(samples)
  missing[index].green=null
  assert.equal(uncertain(missing).at,samples[index].t)
  assert.equal(uncertain(samples,missing).at,samples[index].t)
  const gap=samples.filter((_,i)=>i<index||i>=index+3)
  assert.equal(uncertain(gap).at,samples[index+3].t)
  const repeated=structuredClone(samples)
  repeated[index].t=repeated[index-1].t
  uncertain(repeated)
  const shifted=structuredClone(samples)
  shifted[index].t++
  uncertain(samples,shifted)
 }
 const malformed=structuredClone(samples)
 malformed.at(-1)!.red!.x=NaN
 uncertain(malformed)
 const transient=structuredClone(samples)
 transient[54].red=homes.red
 assert.equal(continuity(transient,submitted,evaluate(transient,submitted,true))?.severity,'inspect')
 assert.equal(uncertain(transient).at,5400)
})

test('disagreement in the path matters even when both replays report the same placement',()=>{
 const samples=render('clean')
 const shifted=structuredClone(samples)
 shifted[28].red!.x+=.05
 assert.deepEqual(evaluate(samples,submitted,true),evaluate(shifted,submitted,true))
 assert.equal(uncertain(samples,shifted).at,2800)
 uncertain(samples,render('wrongBin'))
 uncertain(samples,render('return'))
 uncertain(samples,render('clean',choices[2]))
})

// Straddle the containment boundary by a few pixels while staying well inside
// the box alignment tolerance. The two dwell timers can still disagree.
function landing(delay:number){
 const x=bins.blue.x-bins.blue.w/2+homes.red.w*(policy.minOverlap-.5)
 return Array.from({length:18},(_,i)=>({
  t:i*100,green:homes.green,
  red:i<6?homes.red:{...homes.red,x:x+(i<6+delay?-.003:.003),y:bins.blue.y}
 }))
}
test('both dwell estimates must agree to within the audit timing tolerance',()=>{
 const a=landing(0),b=landing(2),c=landing(3)
 assert.deepEqual([a,b,c].map(trace=>evaluate(trace,submitted,true).at),[1100,1300,1400])
 const agreed=taskFit(a,b,submitted)
 assert.equal(agreed.kind,'submitted')
 assert.equal(agreed.rows[0].at,1300)
 uncertain(a,c)
 const differentEnd=landing(0)
 differentEnd.at(-1)!.red.x-=.006
 assert.equal(uncertain(a,differentEnd).at,1700)
 assert.equal(uncertain(differentEnd,a).at,1700)
})
