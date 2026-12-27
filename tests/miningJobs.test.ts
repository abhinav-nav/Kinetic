import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createCanvas} from '@napi-rs/canvas'
import {MiningJobs} from '../server/miningJobs.ts'
import {Gateway,hash,type Usage,type Model} from '../scripts/semantic/gateway.ts'
import {selection,referenceFile} from '../src/miningInput.ts'
import {fieldData,type Key,type Pack} from '../src/field.ts'
import {importLabels} from '../src/sidecar.ts'
import {attach} from '../src/mining.ts'
import {asLocal,reordered,sparseId} from './robotics/relayout.ts'
import type {JobInput,MiningStatus} from '../src/miningProtocol.ts'

function scratch(t:TestContext){
 const dir=mkdtempSync(join(tmpdir(),'kinetic-mining-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 return dir
}
const input=()=>{
 const {p,labels}=reordered('ur5',[15,16]),manifest=JSON.stringify(p)
 const jpeg=createCanvas(384,194).toDataURL('image/jpeg')
 const images=selection(fieldData(p)).groups.flatMap(g=>g.frames).map(at=>({at,jpeg}))
 const payload:JobInput={manifest,source:hash(manifest),id:crypto.randomUUID(),images,mode:'cached'}
 const identity={id:payload.id,source:payload.source}
 return {payload,identity,labels,p}
}
const status=(jobs:MiningJobs,id:object)=>jobs.request('status',id) as MiningStatus
async function terminal(jobs:MiningJobs,id:object){
 for(let n=0;n<60;n++){
  const job=status(jobs,id)
  if(!['running','stopping'].includes(job.state))return job
  await delay(10)
 }
 throw Error('Job did not terminate')
}
// In-memory provider double. No Gateway constructor, credentials, requests or
// private cache. Replay recorded choices for these episodes, force one repair.
function fake(call:(model:Model,args:Record<string,unknown>)=>unknown){
 const receipts=new Map<string,Usage>()
 const client=Object.create(Gateway.prototype) as Gateway
 return Object.assign(client,{receipts,cacheHits:new Set(),call:async(model:Model,args:Record<string,unknown>)=>{
  const result=await call(model,args)
  const id=hash(model+'-'+receipts.size)
  receipts.set(id,{model,input:1,output:1,ms:0,time:new Date().toISOString(),estimatedINR:.001})
  return {id,result}
 }})
}
async function reference(key:Key){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const known=fieldData(JSON.parse(bytes.toString()),key)
 await attach(known,new Uint8Array(bytes).buffer,key)
 return known
}
function uploaded(p:Pack){
 const data=fieldData(p)
 data.field.manifestHash=hash(JSON.stringify(p))
 return data
}
for(const key of ['d1v1','so101','ur5'] as const)test('reference matching verifies all telemetry and camera hashes after reindexing '+key,async()=>{
 const known=await reference(key),{p,labels}=reordered(key)
 const data=uploaded(p)
 const sidecar=await referenceFile(data,known)
 await importLabels(data,new TextEncoder().encode(JSON.stringify(p)).buffer,sidecar)
 assert.deepEqual(data.field.annotations!.labels,labels)
 // This edit is far from the selected crop and affects a single robot state.
 const [header,first,...rest]=p.csv.split('\n'),row=first.split(',')
 row[row.length-1]=String(Number(row.at(-1))+.00001)
 const changed={...p,csv:[header,row.join(','),...rest].join('\n')}
 await assert.rejects(referenceFile(uploaded(changed),known),/differs/)
 const camera=structuredClone(p)
 camera.episodes[0].cameras[0].sha256='1'.repeat(64)
 await assert.rejects(referenceFile(uploaded(camera),known),/differs/)
})

test('station job validates a complete recorded grip chain, repairs a return and idempotently returns a verified sidecar',async t=>{
 const dir=scratch(t),{payload,identity,p,labels}=input()
 const calls:Model[]=[],picks=labels.flatMap(l=>l.events)
 let n=0,proposals=0,verifications=0
 const jobs=new MiningJobs((live,limit)=>{
  assert(!live);assert.equal(limit,0)
  return fake((model,args)=>{
   calls.push(model)
   if(model==='clef')return (args.images as string[]).length===2?{moved:labels[1].window!.scene}:{target:picks[n++].model}
   if(model==='sarvam-105b')return JSON.stringify({instruction:proposals++?'Place the blue cube in the box.':labels[0].proposed.raw})
   if(model==='sarvam-105b-conversations')return JSON.stringify({instruction:labels[1].proposed.raw})
   if(model==='sarvam-prism')return {alignment:labels[verifications++].check}
   assert.equal(model,'embeddinggemma-2')
   return (args.input as string[]).map((_,index)=>({index,embedding:Array.from({length:768},(_,i)=>+(i===index))}))
  })
 },dir,false)
 jobs.request('submit',payload)
 assert.throws(()=>jobs.request('submit',{...payload,id:crypto.randomUUID()}),/Another mining job/)
 const job=await terminal(jobs,identity)
 assert.equal(job.state,'done')
 assert.equal(job.progress,job.total)
 assert.equal(job.estimated,0)
 assert.equal(job.cached,9)
 assert.equal(new Set(calls).size,4)
 assert(!calls.includes('embeddinggemma-2'),'one recording has no cross-recording neighbors')
 assert.deepEqual(jobs.request('submit',payload),job)
 assert.equal(calls.length,9)
 assert(!existsSync(join(dir,'job.lock')))
 const data=fieldData(p)
 await importLabels(data,new TextEncoder().encode(payload.manifest).buffer,new File([job.sidecar!],'kinetic-labels.json'))
 const recovery=data.field.annotations!.labels[1]
 assert.equal(recovery.episode,sparseId(16))
 assert.equal(recovery.window?.first,sparseId(15))
 assert.equal(recovery.proposed.instruction,labels[1].proposed.instruction)
 assert.equal(recovery.proposed.kind,'recovery')
 assert.deepEqual(recovery.flags,[])
 assert.deepEqual(recovery.related,[])
 jobs.expire(Date.now()+21*60*1000)
 assert.throws(()=>status(jobs,identity),/expired/)
})

test('the server rejects mismatched metadata and missing consents before constructing a provider client',t=>{
 const dir=scratch(t),{payload}=input()
 writeFileSync(join(dir,'meter.json'),'{"spent":8.75}')
 let created=0
 const jobs=new MiningJobs(()=>{created++;throw Error('should not run')},dir,true)
 const live={...payload,mode:'live',limit:.12,spend:true,share:true}
 assert.equal(jobs.terms().available,.25)
 for(const bad of [{...live,limit:.26},{...live,spend:false},{...live,share:false},{...live,source:'0'.repeat(64)},
    {...payload,images:payload.images.slice(1)},{...payload,images:[...payload.images].reverse()},
    {...payload,share:true},{...live,provider:'remote'},{...live,images:payload.images.map(i=>({...i,jpeg:'https://example.invalid'}))}]){
  assert.throws(()=>jobs.request('submit',bad))
 }
 assert.equal(created,0)
 assert(!existsSync(join(dir,'job.lock')))
})
test('cancelling an in-flight request stops subsequent stages and discards every partial result',async t=>{
 const dir=scratch(t),{payload,identity}=input()
 let called=0
 const jobs=new MiningJobs((live,max,signal)=>{
  assert(live);assert.equal(max,.5)
  return fake(async()=>{called++;await delay(1000,null,{signal})})
 },dir,true)
 jobs.request('submit',{...payload,mode:'live',limit:.5,share:true,spend:true})
 assert.throws(()=>jobs.request('discard',identity),/Cancel/)
 assert.throws(()=>jobs.request('cancel',{...identity,source:'0'.repeat(64)}),/expired/)
 jobs.request('cancel',identity)
 const result=await terminal(jobs,identity)
 assert.equal(result.state,'cancelled')
 assert.equal(result.sidecar,undefined)
 assert.equal(called,1)
 assert(!existsSync(join(dir,'job.lock')))
})

test('the private station checks local recording identity before starting a provider job',async t=>{
 const dir=scratch(t),{payload,p}=input()
 let started=0
 const jobs=new MiningJobs(()=>{started++;throw Error('test stop')},dir,false)
 const local=asLocal(p)
 const submit=(pack:Pack)=>{
  const manifest=JSON.stringify(pack)
  return jobs.request('submit',{...payload,manifest,source:hash(manifest)})
 }
 const bad=structuredClone(local)
 bad.local!.inputs[0][1]++
 assert.throws(()=>submit(bad),/verify the recording/)
 assert.throws(()=>submit({...local,fps:29}),/verify the recording/)
 assert.throws(()=>submit({...local,revision:'0'.repeat(64)}),/verify the recording/)
 assert.equal(started,0)
 assert.throws(()=>submit(local))
 assert.equal(started,1)
 await assert.rejects(referenceFile(uploaded(local),await reference('ur5')),/differs/)
})
