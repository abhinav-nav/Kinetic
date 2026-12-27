import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {unzipSync} from 'fflate'
import {fieldData,type Key} from '../src/field.ts'
import {attach} from '../src/mining.ts'
import {decide,fromField} from '../src/desk.ts'
import {exportSplit,exportWithCameras} from '../src/training.ts'
import {prepareForecast,forecastReport,forecastJSON,verifyForecast} from '../src/forecastReport.ts'
import {plan} from '../src/training.ts'
import {wristEvidence,wristImpact,wristReport} from '../src/wristStudy.ts'
import {evaluate,fitForecast} from '../src/commandForecast.ts'
import reference from '../src/forecast.json'
import {reordered,sparseId} from './robotics/relayout.ts'

const options={semantic:true,trim:false,pending:false,windows:{history:2,horizon:16}}
const hash=(zip:Uint8Array)=>createHash('sha256').update(unzipSync(zip)['manifest.json']).digest('hex')
async function real(key:Key='ur5',ids:number[]=[14,16,18]){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(bytes.toString()),key)
 await attach(d,new Uint8Array(bytes).buffer,key)
 let data=fromField(d)
 for(const n of ids)data=decide({...data,episode:n},'keep',true)
 return data
}

test('the numerical worker matches nine saved NumPy offsets on three full drafts including every recording and worst frame',async()=>{
 for(const key of ['ur5','so101','d1v1'] as const){
  const data=await real(key,[])
  const p=await prepareForecast(data,{...options,pending:true},false)
  assert(!JSON.stringify(p.input.items).includes('instruction'))
  const r=forecastReport(p,evaluate(p.input))
  assert.deepEqual(r.datasets.local,reference.datasets[key])
  assert.deepEqual(JSON.parse(forecastJSON(r)),r)
 }
})

test('the manifest fingerprint follows the exact selected ZIP and camera mode, with explicit draft consent',async()=>{
 const data=await real()
 const p=await prepareForecast(data,options,false),withClips=await prepareForecast(data,options,true)
 const a=forecastReport(p,evaluate(p.input)),b=forecastReport(withClips,evaluate(withClips.input))
 const scores=a.datasets.local.scores
 assert.deepEqual(p.input,withClips.input)
 assert.deepEqual(scores,b.datasets.local.scores)
 assert.equal(a.datasets.local.manifestSha256,hash(exportSplit(data,options)))
 assert.notEqual(a.datasets.local.manifestSha256,b.datasets.local.manifestSha256)
 const files=new Map<string,File>()
 for(const i of [14,16,18])for(const c of data.field!.pack.episodes[i].cameras)
  files.set(c.file,new File([new Uint8Array(readFileSync('public/assets/'+c.file))],c.file))
 data.field!.files=files
 const zip=await exportWithCameras(data,options,'reader','forecast',new AbortController().signal,()=>{})
 assert.equal(b.datasets.local.manifestSha256,hash(zip))
 assert.equal(a.datasets.local.draft,false)
 assert.deepEqual([scores[0].reductionPct,scores[2].reductionPct],[24.1380837,-20.2409457])
 const w=scores[2].worst
 assert.deepEqual([w.episode,w.anchor,w.target,w.channel],[16,20,35,'target_z'])
 const only=await real('ur5',[16])
 await assert.rejects(prepareForecast(only,options,false),/both train and validation/)
 await assert.rejects(prepareForecast(data,{...options,semantic:false},false),/training labels/)
 assert((await prepareForecast(only,{...options,pending:true},false)).provenance.draft)
})

test('remapped channels and sparse episode numbers keep the same selected forecast and camera-independent values',async()=>{
 const data=await real()
 const {p,labels}=reordered('ur5')
 const d=fieldData(p)
 d.field.annotations={run:'checked',models:[],labels}
 let custom=fromField(d)
 for(const n of [14,16,18])custom=decide({...custom,episode:n},'keep',true)
 const a=evaluate((await prepareForecast(data,options,false)).input)
 const b=evaluate((await prepareForecast(custom,options,false)).input)
 for(const s of a.scores){
  s.worst.episode=sparseId(s.worst.episode)
  for(const g of s.groups)g.episodes=g.episodes.map(sparseId)
 }
 assert.deepEqual(a,b)
})

test('forecast refuses overlapping recording IDs, bad bounds, non-finite rows and constant targets',async()=>{
 const {input}=await prepareForecast(await real(),options,false)
 const bad=structuredClone(input)
 bad.items[1].group=bad.items[0].group
 assert.throws(()=>evaluate(bad),/both splits/)
 assert.throws(()=>evaluate({...input,items:[...input.items,input.items[0]]}),/duplicate/)
 assert.throws(()=>evaluate({...input,shape:{history:9,horizon:64}}),/history/)
 assert.throws(()=>evaluate({...input,shape:{history:2,horizon:1}}),/history/)
 assert.throws(()=>evaluate({...input,states:input.states.slice(1)}),/ambiguous/)
 assert.throws(()=>evaluate({...input,train:input.train.slice(1)}),/interval|row/)
 assert.throws(()=>evaluate({...input,validation:[...input.validation,'']}),/Unexpected/)
 const change=(line:string,v:string)=>{const f=line.split(',');f[4+input.actions.indexOf('target_x')]=v;return f.join(',')}
 for(const x of ['','NaN','1e70']){
  assert.throws(()=>evaluate({...input,train:[change(input.train[0],x),...input.train.slice(1)]}),/row/)
 }
 assert.throws(()=>evaluate({...input,train:input.train.map(l=>change(l,'0.25'))}),/constant/)
})

test('validation states past the last usable anchor cannot affect the predictions at that offset',async()=>{
 const {input}=await prepareForecast(await real(),options,false)
 const edited=structuredClone(input)
 const j=4+input.actions.length+input.states.indexOf('robot_z')
 for(let i=edited.validation.length-15;i<edited.validation.length;i++){
  const f=edited.validation[i].split(',');f[j]='99';edited.validation[i]=f.join(',')
 }
 const a=evaluate(input),b=evaluate(edited)
 assert.deepEqual(a.scores.at(-1),b.scores.at(-1))
 assert.notEqual(a.scores[0].ridge,b.scores[0].ridge)
 assert.deepEqual(a.scores[0].scale,b.scores[0].scale)
})

test('a verified report binds every frame, score and group to the current split and preserves float types for Python',async()=>{
 const p=await prepareForecast(await real(),options,false)
 const r=forecastReport(p,evaluate(p.input))
 const file=()=>new Blob([forecastJSON(r)])
 assert.equal(await verifyForecast(r,file()),3)
 const bad=structuredClone(r)
 const row=bad.datasets.local.scores[0]
 const check=()=>verifyForecast(r,new Blob([forecastJSON(bad)]))
 row.ridge+=1e-7;assert.equal(await check(),3)
 row.ridge+=1e-3;await assert.rejects(check(),/differs/)
 row.ridge=0;row.worst.held=1;row.scale[0]=2
 assert.match(forecastJSON(bad),/"ridge":0\.0,/)
 assert.match(forecastJSON(bad),/"held":1\.0,/)
 assert.match(forecastJSON(bad),/"scale":\[2\.0,/)
 bad.datasets.local.manifestSha256='0'.repeat(64)
 await assert.rejects(check(),/Different split/)
 const copy=JSON.parse(forecastJSON(r));copy.datasets.local.scores[1].groups[0].episodes[0]++
 await assert.rejects(verifyForecast(r,new Blob([JSON.stringify(copy)])),/differs/)
 await assert.rejects(verifyForecast(r,new Blob(['{'])),/one split/)
 await assert.rejects(verifyForecast(r,new Blob([new Uint8Array(2100000)])),/2 MiB/)
})

test('a stricter wrist cutoff removes entire training episodes and reuses every original validation target and scale',async()=>{
 const data=await real('ur5',[])
 const draft={...options,pending:true}
 const split=plan(data,draft)
 const evidence=wristEvidence(data,split)
 const impact=wristImpact(evidence,.95)
 assert.deepEqual(impact.exclude,[12,40,41,45,46])
 assert.deepEqual(impact.retained.map(x=>x.episode),[34,35])
 assert.equal(impact.rows,2106)
 const prepared=await prepareForecast(data,draft,false)
 const {baseline,comparison}=fitForecast(prepared.input,impact.exclude)
 const file=wristReport(forecastReport(prepared,baseline),impact,comparison)
 assert.deepEqual(baseline,evaluate(prepared.input))
 assert.deepEqual(plan(data,draft),split)
 assert.equal(file.manifestSha256,reference.datasets.ur5.manifestSha256)
 assert.equal(file.draft,true)
 for(const [i,row] of comparison.entries()){
  const current=baseline.scores[i]
  assert.deepEqual(row.scale,current.scale)
  assert.equal(row.current,current.ridge)
  assert.deepEqual(row.groups.map(g=>[g.episodes,g.current,g.windows]),current.groups.map(g=>[g.episodes,g.ridge,g.windows]))
 }
 const r=comparison[1]
 assert.deepEqual([r.trainWindows,r.keptWindows,r.validationWindows,r.trainGroups,r.keptGroups],[12849,10788,3364,23,20])
 assert.deepEqual([r.current,r.stricter,r.better,r.worse],[.1225909,.1233554,1,5])
 assert.throws(()=>fitForecast(prepared.input,[34]),/Only training/)
 assert.throws(()=>fitForecast(prepared.input,[9999]),/Only training/)
 assert.throws(()=>fitForecast(prepared.input,wristImpact(evidence,.99).exclude),/No complete training/)
})

test('return evidence includes the earlier matching colour even outside the selected rows and respects exact cutoffs',async()=>{
 const data=await real('ur5',[35,46])
 const selection={...options,trim:true}
 const split=plan(data,selection)
 assert.equal(split.items[34].split,'omit')
 const evidence=wristEvidence(data,split)
 assert.deepEqual(evidence.map(({episode,weakest:w})=>[episode,w.episode,w.frame,w.score]),[[35,34,141,.90689],[46,45,394,.9361]])
 assert.deepEqual(wristImpact(evidence,.9361).exclude,[])
 assert.deepEqual(wristImpact(evidence,.93611).exclude,[46])
 assert.throws(()=>wristImpact(evidence,NaN))
 assert.throws(()=>wristImpact(evidence,1.1))
 const {p,labels}=reordered('ur5')
 const imported=fieldData(p)
 imported.field.annotations={run:'reordered',models:[],labels}
 const other=fromField(imported),result=plan(other,{...options,pending:true})
 const items=wristEvidence(other,result)
 const {weakest}=items.find(item=>item.episode===sparseId(46))!
 assert.equal(weakest.episode,sparseId(45))
 assert.equal(weakest.frame,394)
})

test('unchanged training rows give exact ties and a different SO-101 selection reproduces the NumPy measurement',async()=>{
 const draft={...options,pending:true}
 for(const key of ['so101','d1v1'] as const){
  const data=await real(key,[]),p=await prepareForecast(data,draft,false)
  const impact=wristImpact(wristEvidence(data,plan(data,draft)),.95)
  const {comparison}=fitForecast(p.input,impact.exclude)
  const r=comparison[1]
  if(key==='so101'){
   assert.equal(impact.rows,0)
   assert.deepEqual(comparison.map(s=>[s.relativeChangePct,s.better+s.worse]),[[0,0],[0,0],[0,0]])
  }else{
   assert.equal(impact.rows,3353)
   assert.deepEqual([r.current,r.stricter,r.keptWindows,r.validationWindows,r.better,r.worse],[.0880269,.0881599,13112,4328,5,5])
  }
 }
})
