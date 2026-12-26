import test from 'node:test'
import assert from 'node:assert/strict'
import logs from '../public/language.json' with {type:'json'}
import data from '../src/pairing-bench.json' with {type:'json'}
import {comparePairs,pairing,readings,type Measurement} from '../src/pairing.ts'

const motions=data as Measurement[]
test('the paired evaluation compares every prompt with each fixed trajectory exactly once',()=>{
 assert.equal(motions.length,12)
 assert.equal(new Set(motions.map(m=>JSON.stringify([m.condition,m.motion]))).size,12)
 for(const m of motions){
  assert(m.frames>0)
  assert.equal(m.scores.length,4)
  assert.equal(new Set(m.scores.map(s=>JSON.stringify(s.task))).size,4)
  for(const s of m.scores){
   const equivalent=s.task.bin===m.motion.bin&&s.task.object===m.motion.object
   assert.equal(s.kind,m.condition==='Settled'?equivalent?'submitted':'alternative':
    m.condition==='Brief loss'?'uncertain':'none')
  }
 }
 const report=comparePairs(logs.rows,motions)
 assert.equal(report.positives,logs.rows.filter(row=>row.expected).length)
 assert.equal(report.pairs,logs.rows.length*motions.length)
})
test('a correction recovers a match, a second transfer requires clarification, labels are never input to the prediction',()=>{
 const target={object:'red',bin:'blue'}
 const correction={text:'Green नहीं, red को blue में डालो।',local:null,model:target,expected:target,check:'supported',failure:false}
 const two={...correction,text:'Put red in blue and then green in gold.',expected:null}
 const fixed=motions.find(m=>m.condition==='Settled'&&m.motion.object==='red'&&m.motion.bin==='blue')!
 assert.deepEqual(pairing(correction,fixed),{expected:'submitted',local:'clarify',model:'submitted',guarded:'submitted'})
 assert.deepEqual(pairing(two,fixed),{expected:'clarify',local:'clarify',model:'submitted',guarded:'clarify'})
 assert.equal(pairing({...correction,expected:null},fixed).guarded,'submitted')
 for(const override of [{failure:true},{check:'unclear'},{check:null},{model:null}]){
  assert.equal(readings({...correction,...override}).guarded,null)
 }
})
