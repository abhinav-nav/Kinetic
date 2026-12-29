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
export class ProjectStorageError extends Error{
 constructor(){super('Browser storage is full or unavailable. Keep this tab open and download your work.')}
}
type StoredRun=Omit<Run,'archive'>&{archive:Blob|ArrayBuffer}
type StoredProject=Omit<Saved,'runs'>&{runs:StoredRun[]}

// WebKit can allow IndexedDB but reject Blob values in a private window.
// Read the ZIPs before opening a transaction so it cannot expire mid-save.
async function forStorage(entry:Saved):Promise<StoredProject>{
 try{
  const runs=await Promise.all(entry.runs.map(async run=>({...run,archive:await run.archive.arrayBuffer()})))
  return {...entry,runs}
 }catch{throw new ProjectStorageError()}
}
function fromStorage(entry:StoredProject):Saved{
 // Existing projects contain Blobs. Both formats remain downloadable.
 const runs=entry.runs.map(run=>({...run,archive:run.archive instanceof Blob?
  run.archive:new Blob([run.archive],{type:'application/zip'})}))
 return {...entry,runs}
}

export async function library(input?:Saved|string,expectedTime?:number):Promise<Saved[]>{
 const write=typeof input==='object'?await forStorage(input):input
 return new Promise((resolve,reject)=>{
  const fail=()=>reject(new ProjectStorageError())
  let r:IDBOpenDBRequest
  try{r=indexedDB.open('kinetic-projects-v1',1)}catch{return fail()}
  let blocked=false
  r.onblocked=()=>{blocked=true;fail()}
  r.onupgradeneeded=()=>r.result.createObjectStore('projects',{keyPath:'id'})
  r.onerror=fail
  r.onsuccess=()=>{
   const db=r.result
   // A previously blocked open may succeed after the user has already retried.
   if(blocked){db.close();return}
   let tx:IDBTransaction
   try{tx=db.transaction('projects',write?'readwrite':'readonly')}catch{db.close();fail();return}
   const store=tx.objectStore('projects')
   let conflict=false
   let list:IDBRequest<StoredProject[]>
   if(write===undefined)list=store.getAll()
   else{
    // Compare and write in one transaction. Older saved projects already have a timestamp.
    const read=store.get(typeof write==='string'?write:write.id)
    read.onsuccess=()=>{
     const previous:StoredProject|undefined=read.result
     if(previous?.time!==expectedTime||typeof write==='string'&&!previous)conflict=true
     else if(typeof write==='string')store.delete(write)
     else store.put({...write,time:Math.max(write.time,(previous?.time??0)+1)})
     list=store.getAll()
    }
   }
   tx.oncomplete=()=>{
    db.close()
    try{
     const entries=list.result.map(fromStorage).sort((a,b)=>b.time-a.time)
     if(conflict)reject(new ProjectConflict(entries,typeof write==='string'))
     else resolve(entries)
    }catch{fail()}
   }
   tx.onabort=()=>{db.close();fail()}
  }
 })
}
declare const KINETIC_WORKER:string
export function runFit(payload:string,progress:(s:string)=>void){
 let worker:Worker|undefined
 let stop:()=>void
 const promise=new Promise<{report:Report,archive:Blob}>((resolve,reject)=>{
  stop=()=>reject(Error('Training stopped. Previous runs are unchanged.'))
  const failed=()=>reject(Error('The training worker could not run. Close unused tabs and try again. Save or export your project before refreshing.'))
  try{worker=new Worker(KINETIC_WORKER)}catch{return failed()}
  worker.onerror=failed
  worker.onmessageerror=failed
  worker.onmessage=({data})=>{
   if(data.error)reject(Error(data.error))
   else if(data.bytes)resolve({report:data.metrics,archive:new Blob([data.bytes],{type:'application/zip'})})
   else if(data.msg)progress(data.msg)
  }
  try{worker.postMessage({project:payload,columns:'',input:new ArrayBuffer(0),epochs:6})}catch{failed()}
 }).finally(()=>worker?.terminate())
 return {promise,cancel:()=>stop()}
}
