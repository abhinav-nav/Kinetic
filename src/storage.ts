import {acceptedIndex,validate,type Take} from './archive.ts'

export type QueueEntry=Omit<Take,'frames'>&{jpegBytes:number}
const name='kinetic-station'
const metadata='queue'
const evidence='takes'
export const drafts='drafts',chunks='draftFrames'
export function draftRange(id:string){return IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER])}
export function clearDraft(tx:IDBTransaction,id:string){
 tx.objectStore(drafts).delete(id)
 tx.objectStore(chunks).delete(draftRange(id))
}
const conflict='This take changed in another tab. Refresh the queue before reviewing it.'
function summary(take:Take):QueueEntry{
 const {frames,...header}=take
 // Size of stored ASCII data URLs, not the browser engine's on-disk allocation.
 return {...header,jpegBytes:frames?.reduce((total,f)=>total+f.length,0)??0}
}
function openArchive(){
 return new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open(name,3)
  let blocked=false
  request.onblocked=()=>{blocked=true;reject(Error('Close older station tabs, then refresh to upgrade the archive.'))}
  request.onupgradeneeded=e=>{
   const db=request.result
   if(e.oldVersion===0)db.createObjectStore(evidence,{keyPath:'id'})
   db.createObjectStore(drafts,{keyPath:'id'})
   db.createObjectStore(chunks,{keyPath:['id','index']})
   if(e.oldVersion>=2)return
   const queue=db.createObjectStore(metadata,{keyPath:'id'})
   if(e.oldVersion===1){
    // Read one legacy record at a time. The original take store is untouched.
    // IDB will roll back the entire upgrade on quota or write failure.
    const cursor=request.transaction!.objectStore(evidence).openCursor()
    cursor.onsuccess=()=>{
     const row=cursor.result
     if(!row)return
     queue.add(summary(row.value))
     row.continue()
    }
   }
  }
  request.onsuccess=()=>{
   const db=request.result
   db.onversionchange=()=>db.close()
   if(blocked)db.close()
   else resolve(db)
  }
  request.onerror=()=>reject(Error('Cannot open local storage. Check browser permissions and free space.'))
 })
}
type Query<T>=(tx:IDBTransaction,done:(result:T)=>void,fail:(reason:string)=>void)=>void
export async function atomic<T>(stores:string[],mode:IDBTransactionMode,run:Query<T>):Promise<T>{
 const db=await openArchive()
 try{
  return await new Promise<T>((resolve,reject)=>{
   const tx=db.transaction(stores,mode)
   let value:T,reason=''
   function fail(message:string){reason=message;tx.abort()}
   tx.oncomplete=()=>resolve(value)
   tx.onabort=()=>reject(Error(reason||'Local storage operation failed. Check available space.'))
   try{run(tx,x=>{value=x},fail)}catch{fail('Unable to start the local transaction.')}
  })
 }finally{db.close()}
}
export function readTake(id:string):Promise<Take>{
 return atomic([evidence],'readonly',(tx,done,fail)=>{
  const read=tx.objectStore(evidence).get(id)
  read.onsuccess=()=>{
   if(!read.result)return fail('Take no longer available. Refresh the review queue.')
   try{done(validate(read.result))}catch{fail('Stored evidence failed validation. Approval is blocked.')}
  }
 })
}
function records(store:IDBObjectStore,done:(list:QueueEntry[])=>void){
 const read=store.getAll()
 read.onsuccess=()=>done(read.result.sort((a:QueueEntry,b:QueueEntry)=>b.created.localeCompare(a.created)))
}
export function listQueue():Promise<QueueEntry[]>{
 return atomic([metadata],'readonly',(tx,done)=>records(tx.objectStore(metadata),done))
}
function sameCapture(a:Take,b:Take){
 const immutable=(t:Take)=>{
  const {audit,review,reviewedAt,note,frames,...header}=t
  return JSON.stringify(header)
 }
 return immutable(a)===immutable(b)&&a.frames?.length===b.frames?.length&&
  (!a.frames||a.frames.every((s,i)=>s===b.frames?.[i]))
}
export async function saveTake(take:Take,fromCapture=false):Promise<QueueEntry[]>{
 const item=validate(take)
 const stores=fromCapture?[metadata,evidence,drafts,chunks]:[metadata,evidence]
 return atomic(stores,'readwrite',(tx,done,fail)=>{
  const queue=tx.objectStore(metadata),full=tx.objectStore(evidence)
  const read=full.get(item.id)
  read.onsuccess=()=>{
   const existing:Take|undefined=read.result
   if(item.review==='pending'){
    if(existing)return fail('Take ID already exists. No evidence was overwritten.')
   }else{
    // Approval and exclusion are single transitions, never an upsert.
    if(!existing||existing.review!=='pending'||!sameCapture(existing,item))return fail(conflict)
   }
   const commit=()=>{
    // A normal live finish retires its temporary data in this same transaction.
    // Failed final writes leave the last committed prefix available for recovery.
    if(fromCapture)clearDraft(tx,item.id)
    full.put(item)
    queue.put(summary(item))
    records(queue,done)
   }
   // Missing ancestors are allowed for independent evidence imports. Reject
   // a cycle even when the missing ancestor is added in a later transaction.
   const visited=new Set<string>([item.id])
   function ancestor(key?:string){
    if(!key)return commit()
    if(visited.has(key))return fail('Retry links cannot form a cycle.')
    visited.add(key)
    const q=queue.get(key)
    q.onsuccess=()=>ancestor(q.result?.parent)
   }
   if(fromCapture){
    const draft=tx.objectStore(drafts).get(item.id)
    draft.onsuccess=()=>{
     if(draft.result?.reason)return fail('A stopped recording cannot be promoted to a completed take.')
     ancestor(item.parent)
    }
   }else ancestor(item.parent)
  }
 })
}
export function removeTake(t:Take):Promise<QueueEntry[]>{
 return atomic([metadata,evidence],'readwrite',(tx,done,fail)=>{
  const queue=tx.objectStore(metadata),full=tx.objectStore(evidence)
  const q=full.get(t.id)
  q.onsuccess=()=>{
   const stored:Take|undefined=q.result
   if(!stored||!sameCapture(stored,t)||stored.review!==t.review||stored.reviewedAt!==t.reviewedAt)return fail(conflict)
   full.delete(t.id)
   queue.delete(t.id)
   records(queue,done)
  }
 })
}
export function exportIndex():Promise<ReturnType<typeof acceptedIndex>>{
 // One read-only snapshot. Do not trust the cached review badge to stand in
 // for actual evidence, and never hold more than one decoded take at a time.
 return atomic([metadata,evidence],'readonly',(tx,done,fail)=>{
  const full=tx.objectStore(evidence)
  records(tx.objectStore(metadata),rows=>{
   const ids=rows.filter(t=>t.review==='accepted'&&(t.origin==='camera'||t.origin==='video')).map(t=>t.id)
   const result:ReturnType<typeof acceptedIndex>=[]
   const invalid=()=>fail('An accepted take has missing or invalid evidence. No index was exported.')
   function step(i:number){
    if(i===ids.length)return done(result)
    const q=full.get(ids[i])
    q.onsuccess=()=>{
     try{
      if(!q.result)return invalid()
      const entry=acceptedIndex([q.result])[0]
      if(!entry||entry.id!==ids[i])return invalid()
      result.push(entry)
      step(i+1)
     }catch{invalid()}
    }
   }
   step(0)
  })
 })
}
