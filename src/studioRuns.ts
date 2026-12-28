import type {Project} from './studioProject.ts'
import type {FitReport} from './reviewMetrics.ts'
export type Report=FitReport&{
 counts:Record<'frames'|'heldFrames'|'idleFrames'|'episodes'|'trainEpisodes'|'removedFrames',number>
 actions:string[],preview:{actual:number[][],unfiltered:number[][],curated:number[][],episode:number}
}
export type Run={id:string,time:number,archive:Blob,report:Report,project:Project}
export type Saved={id:string,project:Project,time:number,runs:Run[],versions:Project[]}
export class ProjectConflict extends Error{
 constructor(readonly entries:Saved[],deleting:boolean){
  super(deleting?'This project changed or was removed in another tab. Check the refreshed list before deleting.':
   'This project changed or was removed in another tab. Save as copy to keep your edits and runs separately.')
 }
}
export function library(write?:Saved|string,expectedTime?:number):Promise<Saved[]>{
 return new Promise((resolve,reject)=>{
  const r=indexedDB.open('kinetic-projects-v1',1)
  r.onupgradeneeded=()=>r.result.createObjectStore('projects',{keyPath:'id'})
  r.onerror=()=>reject(Error('Local storage is unavailable. Download your project instead.'))
  r.onsuccess=()=>{
   const db=r.result,tx=db.transaction('projects',write?'readwrite':'readonly'),store=tx.objectStore('projects')
   let conflict=false
   let list:IDBRequest<Saved[]>
   if(write===undefined)list=store.getAll()
   else{
    // Compare and write in one transaction. Older saved projects already have a timestamp.
    const read=store.get(typeof write==='string'?write:write.id)
    read.onsuccess=()=>{
     const previous:Saved|undefined=read.result
     if(previous?.time!==expectedTime||typeof write==='string'&&!previous)conflict=true
     else if(typeof write==='string')store.delete(write)
     else store.put({...write,time:Math.max(write.time,(previous?.time??0)+1)})
     list=store.getAll()
    }
   }
   tx.oncomplete=()=>{
    db.close()
    const entries=list.result.sort((a,b)=>b.time-a.time)
    if(conflict)reject(new ProjectConflict(entries,typeof write==='string'))
    else resolve(entries)
   }
   tx.onabort=()=>{db.close();reject(Error('Storage full or unavailable. Export the project and policies.'))}
  }
 })
}
declare const KINETIC_WORKER:string
export function runFit(payload:string,progress:(s:string)=>void){
 const worker=new Worker(KINETIC_WORKER)
 let stop:()=>void
 const promise=new Promise<{report:Report,archive:Blob}>((resolve,reject)=>{
  stop=()=>reject(Error('Training stopped. Previous runs are unchanged.'))
  worker.onerror=()=>reject(Error('Unable to start Python. Refresh Studio or use the private worker.'))
  worker.onmessage=({data})=>{
   if(data.error)reject(Error(data.error))
   else if(data.bytes)resolve({report:data.metrics,archive:new Blob([data.bytes],{type:'application/zip'})})
   else if(data.msg)progress(data.msg)
  }
  worker.postMessage({project:payload,columns:'',input:new ArrayBuffer(0),epochs:6})
 }).finally(()=>worker.terminate())
 return {promise,cancel:()=>stop()}
}
