import test from 'node:test'
import assert from 'node:assert/strict'
import {insights,primaryCause,visibility} from '../src/insights.ts'
import {homes,type Sample} from '../src/engine.ts'
import type {Take} from '../src/archive.ts'

function row(id:string,parent?:string,status:Take['result']['status']='block',review:Take['review']='pending',origin:Take['origin']='camera'):Take{
  return {id,parent,origin,review,note:'',created:'2026-12-26T00:00:0'+id+'.000Z',
    result:{status,reason:'',at:600,onset:400},
    command:{text:'red to blue',source:'Local',task:{object:'red',bin:'blue'}},
    samples:[{t:0,...homes},{t:100,...homes}]}
}

test('an empty review list has no manufactured values',()=>{
  const s=insights([])
  assert.equal(s.total,0);assert.equal(s.episodes.length,0)
  assert.equal(s.observedMs,0);assert.deepEqual(s.groups,[])
})
test('camera plus uploads is the default and both synthetic sources stay separate',()=>{
 const all=[row('0'),row('1','0','ready','accepted','video'),row('2',undefined,'block','pending','test'),row('3','2','bin','pending','fixture')]
 const a=insights(all),b=insights(all,'simulated')
 assert.equal(a.total,2);assert.equal(a.recovered,1);assert.equal(a.accepted,1)
 assert.equal(b.total,2);assert.equal(b.recovered,0);assert.equal(b.episodes.length,1)
})
test('count chains once across repeated failures, branches and multiple acceptances',()=>{
 const rows=[row('3','1','ready','accepted'),row('2','0','ready','accepted'),row('1','0'),row('0')]
 const original=structuredClone(rows)
 const s=insights([...rows,rows[0]])
 assert.equal(s.total,4)
 assert.equal(s.recovered,1)
 assert.equal(s.repeated,1)
 assert.equal(s.episodes.length,1)
 assert.equal(s.episodes[0].recoveredBy?.id,'2')
 assert.equal(s.episodes[0].attempts.length,4)
 assert.equal(s.groups[0].repeated,1)
 assert.equal(s.family.get('3')?.first.take.id,'0')
 assert.deepEqual(rows,original)
})
test('pending Ready is not recovery, and a clean accepted original is not an incident',()=>{
 const s=insights([row('0'),row('1','0','ready'),row('2',undefined,'ready','accepted'),row('3','2','ready','accepted')])
 assert.equal(s.episodes.length,1);assert.equal(s.recovered,0)
 assert.equal(s.pending,2);assert.equal(s.flagged,1)
})
test('task changes and simulated parents never resolve a real failure',()=>{
 const t=row('1','0','ready','accepted')
 t.command.task.bin='gold'
 const s=insights([row('0'),t,row('2','0','ready','accepted','test'),row('3',undefined,'block','pending','fixture'),row('4','3','ready','accepted')])
 assert.equal(s.episodes.length,0);assert.equal(s.recovered,0)
 assert.equal(s.unlinked,2)
 assert.deepEqual(s.tasks,['red → blue','red → gold'])
})
test('missing parents, descendants of missing parents and cycles are excluded from recovery',()=>{
 const a=insights([row('0','1'),row('1','0'),row('2','8'),row('3','2','ready','accepted')])
 assert.equal(a.flagged,3);assert.equal(a.total,4)
 assert.equal(a.episodes.length,0);assert.equal(a.unlinked,4)
})
test('a reviewer exclusion can be resolved by a later accepted take',()=>{
 const a=insights([row('0',undefined,'ready','excluded'),row('1','0','ready','accepted')])
 assert.equal(a.recovered,1);assert.equal(a.flagged,1)
 assert.equal(a.groups[0].cause,'excluded')
})
test('visibility integrates observed time only and does not count both missing objects twice',()=>{
 const samples:Sample[]=[{t:0,...homes},{t:100,...homes,red:null},{t:200,red:null,green:null},{t:300,...homes},{t:400,...homes,green:null},{t:1000,...homes},{t:1100,...homes,red:null}]
 const a=visibility(samples,1000)
 assert.equal(a.lostMs,200);assert.equal(a.visibleMs,200);assert.equal(a.unknownMs,600)
 assert.deepEqual(a.windows,[{from:100,to:300,missing:2},{from:400,to:400,missing:1}])
})
test('analysis isolates the main finding and counts low visibility independently',()=>{
 const t=row('1',undefined,'review')
 t.result.reason='Visibility gap during transfer.'
 t.samples[0].red=null
 assert.equal(primaryCause(t),'loss')
 const s=insights([t])
 assert.equal(s.lossTakes,1);assert.equal(s.lostMs,100)
 assert.equal(s.flagged,1);assert.equal(s.groups[0].cause,'loss')
 t.audit={level:'discrepancy',version:'visual-audit-1',stable:4,total:4,conflicts:1,drift95:.03}
 assert.equal(primaryCause(t),'audit')
})
