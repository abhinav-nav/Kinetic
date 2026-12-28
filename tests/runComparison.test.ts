import test from 'node:test'
import assert from 'node:assert/strict'
import {evidence,referenceHash,verifyPair} from '../src/runComparison.ts'
import {aggregate,aloha,alohaCSV} from '../src/aloha.ts'
import manifest from '../studio/reference/decisions.json'
import type {Report} from '../src/studioRuns.ts'

const fake=(frames:number):Report=>({
 counts:{trainFrames:16570,curatedFrames:frames,validationFrames:4043},
 models:{unfiltered:{nmae:.10},curated:{nmae:frames===14181?.12:.11}},
 operator:{snapshot:referenceHash,decisions:[]},split:{validation:manifest.split.validation}
} as unknown as Report)
test('the local comparison only uses supported corrections and a paired control',()=>{
 for(const id of [20,50] as const){
  const e=evidence(id),n=id===20?522:490
  assert.equal(e.prior,id-1)
  assert.match(e.corrected,/^Place the red cylinder/)
  assert.doesNotMatch(e.corrected,/return/i)
  assert.equal(verifyPair(id,fake(14181),fake(14181+n)).frames,n)
  assert.throws(()=>verifyPair(id,fake(14181),fake(14181+n+1)))
 }
})
test('a changed source, split, score or control cannot be presented as verified',()=>{
 for(const mutate of [
  (x:Report)=>{x.split.validation=[0]},(x:Report)=>{x.models.unfiltered.nmae+=.001},
  (x:Report)=>{x.models.curated.nmae=NaN},(x:Report)=>{x.operator!.snapshot='other'},
  (x:Report)=>{x.counts.validationFrames--}
 ]){
  const b=fake(14703);mutate(b)
  assert.throws(()=>verifyPair(20,fake(14181),b))
 }
})
test('ALOHA folds cover each episode exactly once, and compare matched training budgets',()=>{
 assert.deepEqual(aggregate,{worse:39,n:45,frames:119400,episodes:149})
 assert.equal(alohaCSV.trim().split('\n').length,46)
 for(const t of aloha){
  assert.deepEqual(t.folds.flatMap(f=>f.validation),Array.from({length:t.episodes},(_,i)=>i))
  assert.equal(t.folds.reduce((n,f)=>n+f.validationFrames,0),t.frames)
  for(const f of t.folds){
   for(const ids of [f.high,f.random]){
    assert.equal(new Set(ids).size,4)
    assert(ids.every(i=>i>=0&&i<t.episodes&&!f.validation.includes(i)))
    assert.equal(f.trainFrames-f.keptFrames,ids.length*t.frames/t.episodes)
   }
   assert.deepEqual(f.runs.map(r=>r.seed),[42,43,44])
   for(const r of f.runs)assert([r.random,r.high,r.full].every(v=>Number.isFinite(v)&&v>0))
  }
 }
})
