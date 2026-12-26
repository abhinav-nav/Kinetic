import {Zip,ZipPassThrough} from 'fflate'
import {importFolder} from './field.ts'
import type {Snapshot,View} from './snapshot.ts'
import {checkInput,checkOutput,event,frame,Packets,type Phase} from './prepareWire.ts'

export function selection(files:File[],source:Snapshot,views:View[]){
 const format=source.format
 const path=(file:File)=>file.webkitRelativePath.slice(source.folder.length+1)
 const chosen=files.filter(file=>{
  const name=path(file)
  if(name==='meta/info.json'||name==='meta/segment_tags.json')return true
  if(/^data\/[^/]+\/[^/]+\.parquet$/.test(name))return true
  return format==='v2.1'?name==='meta/episodes.jsonl':/^meta\/episodes\/[^/]+\/[^/]+\.parquet$/.test(name)
 })
 chosen.push(...views.flatMap(v=>v.clips))
 if(chosen.length>4096)throw Error('Choose up to 4,096 files. Select fewer views or use the command line.')
 const plan=checkInput({version:1,format,cameras:views.map(v=>v.role),files:chosen.map(f=>({name:path(f),size:f.size}))})
 return {...plan,chosen}
}
type Choice=ReturnType<typeof selection>
export type Step={phase:Phase|'copy'|'receive'|'audit',done:number,total:number}
export async function prepare(plan:Choice,source:Snapshot,signal:AbortSignal,step:(update:Step)=>void){
 if(location.protocol!=='http:'||!['127.0.0.1','localhost'].includes(location.hostname)||document.documentElement.dataset.edition==='review')
  throw Error('Use the full station on this computer.')
 const body=new Blob([frame(plan.header),...plan.chosen],{type:'application/octet-stream'})
 const response=await fetch('/api/prepare',{method:'POST',body,credentials:'omit',redirect:'error',signal})
 if(!response.ok){
  const error=await response.json().catch(()=>null)
  throw Error(typeof error?.error==='string'?error.error:'The station could not read these files. Check the snapshot and retry.')
 }
 if(!response.body||response.headers.get('content-type')!=='application/octet-stream')throw Error('Restart the full station to enable preparation.')
 const stream=response.body.getReader(),input=new Packets(()=>stream.read())
 try{
  for(;;){
   const {raw}=await input.message()
   const update=event.parse(raw)
   if(update.type==='failure')throw Error(update.message)
   if(update.type==='progress'){
    if(update.done>update.total)throw Error('Invalid preparation progress.')
    step({phase:update.phase,done:update.done,total:update.total})
    continue
   }
   const files:File[]=[]
   const total=checkOutput(update.files)
   let done=0
   for(const {name,size} of update.files){
    const parts:BlobPart[]=[]
    for await(const bytes of input.take(size)){
     parts.push(new Uint8Array(bytes))
     done+=bytes.length
    }
    files.push(new File(parts,name,{type:name.endsWith('.json')?'application/json':'video/mp4'}))
    step({phase:'receive',done,total})
   }
   await input.end()
   signal.throwIfAborted()
   step({phase:'audit',done:0,total:1})
   const data=await importFolder(files)
   const p=data.field.pack
   if(!p.local||p.frames!==source.frames||p.episodes.length!==source.episodes||p.robot!==source.robot||p.format!==source.format||
    p.fps!==source.fps||JSON.stringify(p.cameras)!==JSON.stringify(plan.header.cameras)||
    files.length!==1+source.episodes*p.cameras.length)throw Error('The prepared data differs from your selection. Reopen the snapshot and retry.')
   signal.throwIfAborted()
   return {data,files,total}
  }
 }finally{await stream.cancel().catch(()=>{})}
}

// Files are already compressed. Store one preview at a time without
// recompressing or inflating any untrusted archive in the browser.
export async function preparedZip(files:File[]){
 checkOutput(files.map(({name,size})=>({name,size})))
 const parts:BlobPart[]=[]
 let done=false
 const zip=new Zip((error,chunk,last)=>{
  if(error)throw error
  parts.push(new Uint8Array(chunk))
  done=last
 })
 try{
  for(const file of files){
   const entry=new ZipPassThrough(file.name)
   entry.mtime=new Date(2000,0,1)
   entry.os=3
   entry.attrs=0o100600*65536
   zip.add(entry)
   entry.push(new Uint8Array(await file.arrayBuffer()),true)
  }
  zip.end()
  if(!done)throw Error('Could not finish the prepared archive.')
  return new Blob(parts,{type:'application/zip'})
 }finally{if(!done)zip.terminate()}
}
