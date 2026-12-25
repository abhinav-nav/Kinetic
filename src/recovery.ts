import {partialCaptureSchema,type Capture} from './archive.ts'
import {atomic,clearDraft,draftRange,drafts,chunks} from './storage.ts'
import type {Sample} from './engine.ts'

type Header=Pick<Capture,'command'|'calibration'|'parent'>&{
 clock:NonNullable<Capture['clock']>, origin:'video'|'camera'|'test'
}
export type Interruption='Left capture'|'Tab hidden'|'Source changed'|'Frame error'|'Feed stalled'
export type Draft=Header&{
 id:string,updated:number,count:number,lastMs:number,reason?:Interruption
}
type Pair={sample:Sample,jpeg:string}
const batchSize=5
const idleMs=30_000
function available(d:Draft){return !!d.reason||Date.now()-d.updated>=idleMs}

async function append(header:Header&{id:string},offset:number,batch:Pair[],reason?:Interruption){
 return atomic<void>([drafts,chunks],'readwrite',(tx,done,fail)=>{
  const meta=tx.objectStore(drafts),frames=tx.objectStore(chunks)
  const read=meta.get(header.id)
  read.onsuccess=()=>{
   const prior:Draft|undefined=read.result
   if(prior?.reason||(prior?prior.count!==offset||offset===0:offset!==0))return fail('Interrupted prefix changed.')
   let lastMs=prior?.lastMs??-1
   for(const [i,pair] of batch.entries()){
    if(pair.sample.t<=lastMs||offset+i>=320)return fail('Invalid interruption timeline.')
    lastMs=pair.sample.t
    frames.add({...pair,id:header.id,index:offset+i})
   }
   meta.put({...header,updated:Date.now(),count:offset+batch.length,lastMs,reason} satisfies Draft)
   done()
  }
 })
}

// Writes never block the video callback. The first frame is its own batch.
// A failed append disables later writes so a gap can never appear to be continuous.
export function startJournal(header:Header,failed:()=>void){
 const id=crypto.randomUUID()
 let tail=Promise.resolve(),next=0,buffer:Pair[]=[],closed=false,broken=false
 function flush(reason?:Interruption){
  if(!buffer.length&&(!next||!reason))return
  const batch=buffer,offset=next
  next+=batch.length
  buffer=[]
  tail=tail.then(async()=>{
   if(!broken)await append({...header,id},offset,batch,reason)
  }).catch(()=>{broken=true;failed()})
 }
 return {
  id,
  push(sample:Sample,jpeg:string){
   if(closed||broken)return
   buffer.push({sample,jpeg})
   if(!next||buffer.length===batchSize)flush()
  },
  seal(reason?:Interruption){
   if(!closed){closed=true;flush(reason)}
   return tail
  }
 }
}
export function listInterrupted():Promise<Draft[]>{
 return atomic([drafts],'readonly',(tx,done)=>{
  const read=tx.objectStore(drafts).getAll()
  read.onsuccess=()=>done((read.result as Draft[]).filter(available).sort((a,b)=>b.updated-a.updated))
 })
}
function withDraft<T>(d:Draft,mode:IDBTransactionMode,run:(tx:IDBTransaction,done:(x:T)=>void,fail:(msg:string)=>void)=>void){
 return atomic<T>([drafts,chunks],mode,(tx,done,fail)=>{
  const read=tx.objectStore(drafts).get(d.id)
  read.onsuccess=()=>{
   const row:Draft|undefined=read.result
   if(!row||!available(row)||row.count!==d.count||row.updated!==d.updated||row.reason!==d.reason)
    return fail('This recording has changed or is still active. Refresh before continuing.')
   run(tx,done,fail)
  }
 })
}
export function discardInterrupted(d:Draft){
 return withDraft<void>(d,'readwrite',(tx,done)=>{clearDraft(tx,d.id);done()})
}
function assemble(d:Draft,pairs:(Pair&{index:number})[]){
 if(pairs.length!==d.count||pairs.at(-1)?.sample.t!==d.lastMs||
   pairs.some(({index,sample},i)=>index!==i||i>0&&pairs[i-1].sample.t>=sample.t))throw Error()
 const {reason,count,lastMs,updated,...meta}=d
 const partial=partialCaptureSchema.parse({...meta,samples:pairs.map(p=>p.sample),frames:pairs.map(p=>p.jpeg)})
 return {version:'kinetic.interrupted.v1' as const,complete:false as const,
  reason:reason??'Capture did not commit',lastWriteUTC:new Date(updated).toISOString(),partial}
}
export type Recovered=ReturnType<typeof assemble>
export function readInterrupted(d:Draft){
 return withDraft<Recovered>(d,'readonly',(tx,done,fail)=>{
  const read=tx.objectStore(chunks).getAll(draftRange(d.id))
  read.onsuccess=()=>{
   try{done(assemble(d,read.result))}
   catch{fail('Incomplete or invalid recovery data. This recording cannot be opened.')}
  }
 })
}
