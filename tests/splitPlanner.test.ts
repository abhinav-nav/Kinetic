import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {strFromU8,unzipSync} from 'fflate'
import {fieldData,type Key} from '../src/field.ts'
import {attach} from '../src/mining.ts'
import {decide,fromField,reviewFile,type Dataset} from '../src/desk.ts'
import {exportSplit,plan} from '../src/training.ts'
import {defaultWindows as shape} from '../src/actionWindows.ts'
import {forecastCoverage,reviewPlan,usableAnchors} from '../src/splitPlanner.ts'
import {makeFlag} from '../src/labelFlags.ts'
import {reordered,sparseId} from './robotics/relayout.ts'

async function load(key:Key='ur5'){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(bytes.toString()),key)
 await attach(d,new Uint8Array(bytes).buffer,key)
 return fromField(d)
}
const cfg={semantic:true,pending:false,trim:false,windows:shape}
const study=(data:Dataset)=>reviewPlan(data,shape,false,'study')
const accept=(data:Dataset,n:number)=>decide({...data,episode:n},'keep',true)
function flag(data:Dataset,n:number){
 const pin=makeFlag(data.field!,n,{frame:25,camera:0,reason:'evidence',comment:'Check this grip',suggestion:''})
 return decide({...data,episode:n},'flag',false,'all',true,pin)
}

test('the longest forecast offset excludes padded samples, episode starts and commands beyond a grip',()=>{
 assert.equal(usableAnchors(20,36,shape),0)
 assert.equal(usableAnchors(20,37,shape),1)
 assert.equal(usableAnchors(20,37,{history:1,horizon:16}),1)
 assert.equal(usableAnchors(20,42,{history:8,horizon:16}),0)
 assert.equal(usableAnchors(20,43,{history:8,horizon:16}),1)
 assert.equal(usableAnchors(20,43,{history:8,horizon:16},{first:27,endExclusive:43}),1)
 assert.equal(usableAnchors(20,43,{history:8,horizon:16},{first:20,endExclusive:42}),0)
 assert.equal(usableAnchors(0,60,{history:1,horizon:1}),0)
})

test('three reviews cover all five UR5 group requirements with independent sources and exact evidence pins',async()=>{
 let data=await load()
 const initial=study(data)
 assert.deepEqual(initial.meters.map(t=>[t.current,t.available,t.need]),[[0,6,2],[0,23,2],[0,2,1]])
 assert.deepEqual(initial.suggestions.map(s=>[s.episode,s.frame,s.split,s.windows.map(w=>w.anchors)]),
  [[14,234,'train',[68,81]],[16,155,'validation',[105]],[18,267,'train',[83,73]]])
 assert.equal(new Set(initial.suggestions.map(s=>s.group)).size,3)
 assert.equal(initial.projected,1045)
 assert.deepEqual(data.checks,{})
 data=accept(data,16)
 const checks=structuredClone(reviewFile(data))
 const report=study(data)
 assert.deepEqual(reviewFile(data),checks)
 assert.deepEqual([report.rows,report.train,report.validation,report.projected],[316,0,1,1045])
 assert.equal(report.absent.length,1)
 assert.equal(report.matches.has(report.absent[0].instruction),false)
 assert.equal(report.suggestions.length,2)
 for(const s of report.suggestions)data=accept(data,s.n)
 const done=study(data)
 assert(done.complete&&!done.blocked)
 assert.equal(done.suggestions.length,0)
 assert.equal(done.absent.length,1)
 const split=plan(data,cfg)
 assert.deepEqual(forecastCoverage(data,split,shape),{forecast:true,study:true})
 assert.equal(split.rows,report.projected)
 const zip=unzipSync(exportSplit(data,cfg,'reader','forecast'))
 const m=JSON.parse(strFromU8(zip['manifest.json']))
 assert.deepEqual([m.train,m.validation,m.rows,m.draft],[2,1,1045,false])
 assert.deepEqual(m.items.filter((x:{rows:number})=>x.rows).map((x:{episode:number})=>x.episode),[14,16,18])
})

test('paused confirmations, prior disputes, holds and exclusions cannot count or appear as suggestions',async()=>{
 let data=accept(await load(),16)
 data=flag(data,15)
 data=flag(data,14)
 data=decide({...data,episode:35},'exclude',false,'all',true)
 data.report.episodes[18].status='hold'
 const result=study(data)
 assert.equal(result.blocked,true)
 assert.equal(result.complete,false)
 assert.equal(result.rows,0)
 assert.deepEqual(result.meters[2],{split:'validation',role:'return',need:1,current:0,available:0})
 assert.deepEqual(result.suggestions.map(s=>s.episode),[28,33])
 assert(data.checks[16].accepted)
 const again=decide({...data,episode:15},undefined,false,'all',true)
 assert.equal(study(again).rows,316)
 assert.equal(study(again).blocked,false)
})

test('motion-only keeps can be reviewed without being silently included or losing notes',async()=>{
 let data=await load()
 data=decide({...data,episode:14},'keep',false)
 data.checks[14].note='Measure the second grip'
 const before=structuredClone(data.checks)
 const result=study(data)
 assert.equal(result.suggestions[0].episode,14)
 assert.deepEqual(data.checks,before)
 assert.equal(result.rows,0)
 assert.equal(plan(data,{...cfg,pending:true}).items[14].split,'omit')
 assert.equal(data.checks[14].accepted,undefined)
 assert.equal(accept(data,14).checks[14].note,'Measure the second grip')
})

test('multiple placements from a single original recording do not fill two training slots',async()=>{
 let data=await load()
 data=accept(accept(data,13),14)
 const result=study(data)
 assert.equal(data.field!.pack.episodes[13].source,data.field!.pack.episodes[14].source)
 assert.deepEqual(result.meters.map(m=>m.current),[1,1,0])
 assert.deepEqual(result.suggestions.map(s=>s.episode),[16,18])
 assert.equal(result.unit,'recordings')
})

test('a single local pair cannot be split and sparse IDs still jump to the remapped wrist',()=>{
 const {p,labels}=reordered('ur5',[15,16])
 const d=fieldData(p)
 d.field.annotations={run:'verified',models:[],labels}
 const data=fromField(d)
 const result=study(data)
 assert(result.blocked&&!result.complete)
 assert.equal(result.meters[2].available,0)
 assert.deepEqual(result.suggestions.map(s=>[s.episode,s.n,s.camera,s.frame]),[[sparseId(15),0,0,122],[sparseId(16),1,0,155]])
 const after=study(accept(accept(data,0),1))
 assert.deepEqual([after.train,after.validation,after.suggestions.length],[2,0,0])
 assert(after.blocked)
})

test('SO-101 plans use episode fallback and expose exact instruction matches separately',async()=>{
 for(const key of ['so101','d1v1'] as const){
  const d=await load(key)
  const shape={history:8,horizon:64}
  const before=reviewPlan(d,shape,true,'forecast')
  assert.equal(before.unit,'episodes')
  assert.deepEqual(before.suggestions.map(c=>c.episode),[0,4])
  const data=accept(d,4)
  const p=reviewPlan(data,shape,true,'forecast')
  assert.equal(p.matches.get(p.coverage.validationOnly[0].instruction)?.episode,0)
  assert.equal(p.suggestions.length,1)
  const confirmed=accept(data,p.suggestions[0].n)
  const report=plan(confirmed,{...cfg,windows:shape,trim:true})
  assert.equal(report.rows,before.projected)
  assert.deepEqual(forecastCoverage(confirmed,report,shape),{forecast:true,study:false})
 }
})
