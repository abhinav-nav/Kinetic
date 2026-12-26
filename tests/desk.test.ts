import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {dataset,decide,scale,series,issueRow,pose,rig,reviewFile} from '../src/desk.ts'

test('gap navigation uses recorded samples and leaves a discontinuity in both traces',()=>{
 const d=dataset(),ep=d.report.episodes[d.episode]
 const r=issueRow(ep,ep.issues[0])
 assert.equal(ep.samples[r-1].frame,19)
 assert.equal(ep.samples[r].frame,23)
 assert.equal(scale(ep).fraction(r),23/59)
 assert.equal(scale(ep).nearest(20/59),r-1)
 assert.equal(scale(ep).nearest(22/59),r)
 const t=series(ep,0)
 assert.equal(t.a.split('M').length,3)
 assert.equal(t.s.split('M').length,3)
})
test('review advances to the next pending episode without admitting integrity holds',()=>{
 let d=dataset()
 assert.throws(()=>decide(d,'keep'),/integrity/)
 d=decide(d,'exclude')
 assert.equal(d.episode,2)
 d=decide(d,'keep')
 assert.equal(d.episode,3)
 d=decide(d,'exclude')
 assert.equal(d.episode,0)
 d=decide(d,'keep')
 const out=reviewFile(d)
 assert.deepEqual(out.episodes.map(e=>e.decision),['keep','exclude','keep','exclude'])
 assert.ok(out.synthetic)
 assert.doesNotMatch(JSON.stringify(out),/"samples"|"action":\[|"state":\[/)
 assert.equal(reviewFile(decide(d,undefined)).episodes[0].decision,'pending')
})
test('monotonic and disordered episodes, one-sample signals and mismatched vectors stay readable',()=>{
 const d=dataset('episode_index,frame_index,timestamp,action.0\n10,14,0.2,1\n10,9,0.1,1\n20,0,0,0\n')
 const [first,second]=d.report.episodes
 assert.equal(scale(first).indexed,false)
 assert.equal(scale(first).nearest(.75),1)
 assert.equal(scale(second).fraction(0),0)
 assert.equal(scale(second).nearest(1),0)
 assert.doesNotMatch(series(second,0).a,/NaN|Infinity/)
 assert.equal(series(second,0).s,'')
 assert.equal(pose([0]),null)
 assert.equal(pose([0,null,2]),null)
 assert.equal(pose([0,0,90]),null)
})
test('the example arm reconstructs its tip from joint offsets and keeps the wrist vertical',()=>{
 const straight=pose([.36,-1.14,1.58])!
 assert.deepEqual(straight.tip.slice(0,2),[rig.upper+rig.fore,rig.base-rig.tool])
 const spun=pose([.36-Math.PI/2,-1.14,1.58])!
 assert(Math.abs(spun.tip[0])<1e-9)
 assert(Math.abs(spun.tip[2]+rig.upper+rig.fore)<1e-9)
 for(const e of dataset().report.episodes)for(const s of e.samples){
  assert(pose(s.action)!.tip[1]>0)
  assert(pose(s.state)!.tip[1]>0)
 }
})

test('raw log reviews follow the recording across renames and reject changed data and missing identity',async()=>{
 const {localLog,restoreReview}=await import('../src/desk.ts')
 const input=(delta=0)=>Array.from({length:8},(_,i)=>JSON.stringify({
  episode_index:5,frame_index:i,timestamp:i/30,action:[0.10*i+delta,0.23*i]
 })).join('\n')
 const base=await localLog(new File([input()],'arm.jsonl'))
 const record=reviewFile(decide(base,'exclude'))
 const renamed=await localLog(new File([input()],'renamed.jsonl'))
 const json=JSON.stringify(record)
 const restored=restoreReview(renamed,json)
 assert.equal(restored.checks[5].decision,'exclude')
 const changed=await localLog(new File([input(0.1)],'arm.jsonl'))
 assert.throws(()=>restoreReview(changed,json))
 assert.throws(()=>restoreReview(renamed,JSON.stringify({...record,logSha256:undefined})))
 assert.throws(()=>restoreReview(renamed,JSON.stringify({...record,semanticRun:'wrong'})))
 assert.throws(()=>restoreReview(renamed,JSON.stringify({...record,episodes:[{...record.episodes[0],accepted:'invented'}]})))
})
