import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {unzipSync} from 'fflate'
import {decide,fromField,localLog,reviewFile} from '../src/desk.ts'
import {importFolder,loadField} from '../src/field.ts'
import {makeFlag} from '../src/labelFlags.ts'
import {projectBackup,inspectBackup} from '../src/projectBackup.ts'
import {projectLimit} from '../src/projects.ts'
import {plan,exportSplit} from '../src/training.ts'
import {storeFiles} from '../src/storeFiles.ts'
import {digest} from '../src/fileDigest.ts'
import {sparseId,writeFixture} from './robotics/relayout.ts'

async function folder(){
 const dir=mkdtempSync(join(tmpdir(),'kinetic-test-'))
 try{
  writeFixture(dir,'ur5',[15,16],'local').attach()
  const files=readdirSync(dir).map(name=>new File([readFileSync(join(dir,name))],name))
  files.push(new File(['not reviewed'],'unrelated.mp4'),new File(['private'],'ignore.txt'))
  const data=fromField(await importFolder(files),sparseId(16))
  data.checks[sparseId(16)]={note:'Observe the wrist at F155'}
  return decide(data,'keep',true)
 }finally{rmSync(dir,{recursive:true,force:true})}
}
const name='Camera review · 青'
const source={name,labels:true}

test('project ZIP preserves selected local media, exact labels and a sparse recovery through a byte-identical training export',async()=>{
 const data={...await folder(),episode:1}
 const zip=await projectBackup({...source,data})
 const entries=unzipSync(new Uint8Array(await zip.arrayBuffer()))
 assert.equal(Object.keys(entries).length,8)
 assert(!entries['unrelated.mp4']&&!entries['ignore.txt'])
 const restored=await inspectBackup(zip)
 assert.equal(restored.name,name)
 assert.equal(restored.data.project,undefined)
 assert.equal(restored.data.episode,1)
 assert.equal(restored.labels,true)
 assert.deepEqual(reviewFile(restored.data),reviewFile(data))
 const config={semantic:true,trim:false,pending:false,windows:{history:2,horizon:16}}
 const numeric=(input:typeof data)=>exportSplit(input,config,readFileSync('scripts/semantic/read_training.py','utf8'),readFileSync('scripts/semantic/forecast.py','utf8'))
 assert.equal(plan(restored.data,config).items[1].rows,316)
 assert.deepEqual(numeric(restored.data),numeric(data))
 assert.deepEqual(await (await projectBackup(restored)).arrayBuffer(),await zip.arrayBuffer())
})

test('restoring a prior dispute keeps the return blocked even in draft mode',async()=>{
 const input=await folder()
 const flag=makeFlag(input.field!,0,{reason:'object',camera:0,frame:307,comment:'Check colour',suggestion:''})
 const data=decide({...input,episode:0},'flag',false,'all',true,flag)
 const restored=await inspectBackup(await projectBackup({...source,data,labels:false}))
 assert.equal(restored.labels,false)
 assert.deepEqual(restored.data.checks[sparseId(15)].flag,flag)
 const recovery=plan(restored.data,{semantic:true,trim:false,pending:true}).items[1]
 assert.equal(recovery.rows,0)
 assert.deepEqual(recovery.blockedBy,{episode:sparseId(15),reason:'object',camera:0,frame:307})
})

test('reference backup resolves only its pinned field data and log backup carries no original filename or browser identifier',async t=>{
 t.mock.method(globalThis,'fetch',async(url:string)=>{
  assert.equal(url,'/assets/field-so101.json')
  return new Response(readFileSync('public'+url))
 })
 const data=fromField(await loadField('so101'),19)
 const link=await projectBackup({...source,data})
 assert.deepEqual(Object.keys(unzipSync(new Uint8Array(await link.arrayBuffer()))),['project.json','review.json'])
 const next=await inspectBackup(link)
 assert.equal(next.data.field?.key,'so101')
 assert.equal(next.data.episode,19)
 const raw='episode_index,frame_index,timestamp,action.0\n0,0,0,1\n0,1,0.04,0\n'
 const log=await localLog(new File([raw],'unique-customer-id.csv'))
 log.project={name,id:'private-browser-key',labels:false,episode:0,saved:{},version:42}
 const zip=await projectBackup({name,labels:false,data:log})
 assert.doesNotMatch(await zip.text(),/private-browser-key|unique-customer-id/)
 const opened=await inspectBackup(zip)
 assert.equal(opened.data.project,undefined)
 assert.equal(await opened.data.file?.text(),raw)
 assert.equal(opened.data.logSha256,log.logSha256)
})

test('damaged, renamed, concatenated, truncated and oversized project archives are refused',async()=>{
 const zip=await projectBackup({...source,data:await folder()})
 const alter=(offset:number)=>new Blob([zip.slice(0,offset),new Uint8Array([47]),zip.slice(offset+1)])
 const bytes=new Uint8Array(await zip.arrayBuffer())
 const original=unzipSync(bytes)
 const replace=(key:string)=>alter(Buffer.from(bytes).indexOf(Buffer.from(original[key]))+5)
 for(const bad of [new Blob([]),new Blob([zip,zip]),zip.slice(0,-5),alter(8),alter(31),alter(zip.size-10),
  replace('review.json'),replace('kinetic-labels.json'),replace('field-ur5-16-1.mp4')]){
  await assert.rejects(inspectBackup(bad),/intact Kinetic project backup/)
 }
 await assert.rejects(inspectBackup({size:projectLimit*2} as Blob),/intact/)
})

test('valid ZIP and refreshed inventory still cannot change an accepted instruction or replace verified camera evidence',async()=>{
 const zip=await projectBackup({...source,data:await folder()})
 const entries=unzipSync(new Uint8Array(await zip.arrayBuffer()))
 async function modified(file:string,replace:(raw:Uint8Array)=>Uint8Array){
  const index=JSON.parse(new TextDecoder().decode(entries['project.json']))
  const out:File[]=[]
  for(const item of index.files){
   const raw=entries[item.name]
   const updated=new Uint8Array(item.name===file?replace(raw):raw)
   item.size=updated.length
   item.sha256=await digest(updated.buffer)
   out.push(new File([updated],item.name))
  }
  return storeFiles([new File([JSON.stringify(index)+'\n'],'project.json'),...out])
 }
 const instruction=await modified('review.json',raw=>{
  const review=JSON.parse(new TextDecoder().decode(raw))
  review.episodes[1].accepted='Altered proposal'
  return new TextEncoder().encode(JSON.stringify(review))
 })
 await assert.rejects(inspectBackup(instruction),/intact/)
 await assert.rejects(inspectBackup(await modified('field-ur5-16-1.mp4',raw=>raw.slice(1))),/intact/)
})
