import test from 'node:test'
import assert from 'node:assert/strict'
import {createCanvas} from '@napi-rs/canvas'
import {evaluate,finalFrame,tracker,type Sample,homes,bins,overlap} from '../src/engine.ts'
import {simulate,type Scene} from '../src/scene.ts'
import {localCommand,type Task} from '../src/domain.ts'
import {validateDecision} from '../server/sarvam.ts'
import {makeTake,pack,unpack,validate} from '../src/archive.ts'
const task:Task={object:'red',bin:'blue'}
function run(scene:Scene){
 const ctx=createCanvas(320,180).getContext('2d') as unknown as CanvasRenderingContext2D
 return simulate(ctx,scene,task)
}
const clean=run('clean'),detour=run('detour')
const c={origin:'fixture' as const,command:{...localCommand('red block into blue bin'),task},samples:clean,scene:'clean' as const}
test('motion latch survives return home and correct final frame',()=>{
 assert(finalFrame(detour.at(-1)!,task))
 const r=evaluate(detour,task,true)
 assert.equal(r.status,'block')
 assert.equal(r.at-r.onset,200)
 assert.deepEqual(evaluate(detour.filter(f=>f.t<=r.at),task),r)
})
test('exactly one settled move is eligible',()=>{
 assert.equal(evaluate(clean,task,true).status,'ready')
 assert.equal(evaluate(run('cross'),task,true).status,'ready')
})
test('bad direction, both moved and disappearing blocks',()=>{
 assert.equal(evaluate(run('wrongBin'),task,true).status,'bin')
 assert.equal(evaluate(run('double'),task,true).status,'review')
 assert.equal(evaluate(run('occluded'),task,true).status,'review')
})
test('missing frames, incomplete transfer, never armed and clock regression fail closed',()=>{
 assert.equal(evaluate(clean.filter(f=>f.t<400||f.t>800),task,true).status,'review')
 assert.equal(evaluate(clean.slice(0,30),task,true).status,'review')
 assert.equal(evaluate([...clean.slice(0,15),...clean],task,true).status,'review')
 assert.equal(evaluate(clean.map(f=>({...f,red:null})),task,true).status,'review')
 assert.equal(evaluate(clean.slice(31).map((f,i)=>({...f,t:i*100})),task,true).status,'review')
})
test('a frozen home times out',()=>{
 const a:Sample[]=Array.from({length:121},(_,i)=>({t:i*100,...homes}))
 assert.equal(evaluate(a,task).status,'review')
})
test('containment uses footprint and the bin, not centroid only',()=>{
 assert.equal(overlap(homes.red,bins.blue),0)
 assert(overlap({...homes.red,x:bins.blue.x-bins.blue.w/2},bins.blue)<.8)
})
test('ambiguous components cannot produce a synthetic centroid',()=>{
 const c=createCanvas(160,90).getContext('2d')
 c.fillStyle='#e63c32';c.fillRect(25,15,14,14);c.fillRect(90,15,14,14)
 assert.equal(tracker(160,90)(c.getImageData(0,0,160,90),0).red,null)
})
test('local parser abstains on conflicting or missing slots',()=>{
 for(const phrase of ['red green blue','that one to blue','do not move red to blue','red to gold or blue'])assert.equal(localCommand(phrase).task,null)
 assert.deepEqual(localCommand('लाल ब्लॉक को नीले डिब्बे में रखो').task,task)
})
test('model output needs grounded evidence and known IDs',()=>{
 const d={object:'red',bin:'blue',objectQuote:'red',binQuote:'blue',clear:true}
 assert.deepEqual(validateDecision('move red to blue',d),task)
 assert.equal(validateDecision('move green to blue',d),null)
 assert.equal(validateDecision('move red to blue',{...d,clear:false}),null)
 assert.throws(()=>validateDecision('move red to blue',{...d,bin:'orange'}))
})
test('evidence round-trips and rejects corruption',async()=>{
 const t=makeTake(c),file=await pack(t)
 assert.deepEqual(await unpack(file),t)
 await assert.rejects(()=>unpack(file.replace('red block','blue block')))
 assert.throws(()=>validate({...t,result:{...t.result,at:1}}))
 assert.throws(()=>validate({...t,origin:'camera',scene:undefined}))
 assert.throws(()=>validate({...t,parent:t.id}))
})
test('held take cannot become accepted via the export format',()=>{
 const t=makeTake({...c,samples:detour,scene:'detour'})
 assert.throws(()=>validate({...t,review:'accepted',reviewedAt:t.created}))
})

