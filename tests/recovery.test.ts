import test,{beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory,IDBKeyRange,IDBObjectStore} from 'fake-indexeddb'
import {localCommand} from '../src/domain.ts'
import {bins,homes} from '../src/engine.ts'
import {makeTake,unpack,pack} from '../src/archive.ts'
import {startJournal,listInterrupted,readInterrupted,discardInterrupted} from '../src/recovery.ts'
import {atomic,chunks,drafts,exportIndex,listQueue,readTake,saveTake} from '../src/storage.ts'

beforeEach(()=>{Object.assign(globalThis,{indexedDB:new IDBFactory(),IDBKeyRange})})
const header={
 clock:{startUTC:'2026-12-25T22:41:15.000Z',width:640,height:360,sourceTime:0},
 origin:'video' as const,
 command:{...localCommand('red to blue'),task:{object:'red' as const,bin:'blue' as const}}
}
const samples=Array.from({length:14},(_,i)=>({
 t:i*100,green:homes.green,red:i<6?homes.red:{...homes.red,x:bins.blue.x,y:bins.blue.y}
}))
const frames=samples.map((_,i)=>'data:image/jpeg;base64,'+Buffer.alloc(2048,i).toString('base64'))
function record(n=samples.length,onFail:()=>void=()=>assert.fail('journal failed')){
 const journal=startJournal(header,onFail)
 for(let i=0;i<n;i++)journal.push(samples[i],frames[i])
 return journal
}
const take=(id?:string)=>makeTake({...header,samples,frames},id)
function countFrames(){
 return atomic<number>([chunks],'readonly',(tx,done)=>{
  const q=tx.objectStore(chunks).count()
  q.onsuccess=()=>done(q.result)
 })
}
function expire(id:string){
 return atomic<void>([drafts],'readwrite',(tx,done)=>{
  const store=tx.objectStore(drafts),q=store.get(id)
  q.onsuccess=()=>{store.put({...q.result,updated:Date.now()-31_000});done()}
 })
}
test('an interruption with an apparently clean trajectory stays outside review, index and imports',async()=>{
 const j=record()
 await j.seal('Tab hidden')
 const [d]=await listInterrupted()
 assert.equal(d.id,j.id)
 assert.equal(d.count,14)
 assert.equal(d.lastMs,1300)
 assert(!JSON.stringify(d).includes('jpeg'))
 const r=await readInterrupted(d)
 assert.equal(r.version,'kinetic.interrupted.v1')
 assert.equal(r.complete,false)
 assert.equal(take(j.id).result.status,'ready')
 assert.deepEqual(r.partial.frames,frames)
 assert.deepEqual(r.partial.samples,samples)
 assert.equal(r.reason,'Tab hidden')
 assert(!('review' in r.partial))
 assert(!('result' in r.partial))
 await assert.rejects(unpack(JSON.stringify(r)),/version/)
 await assert.rejects(saveTake(take(j.id),true),/stopped/)
 assert.equal(await countFrames(),14)
 assert.deepEqual(await listQueue(),[])
 assert.deepEqual(await exportIndex(),[])
 await assert.rejects(readTake(d.id),/no longer/)
})
test('an empty or repeated shutdown creates no phantom frames',async()=>{
 const empty=record(0)
 await empty.seal('Left capture')
 assert.deepEqual(await listInterrupted(),[])
 const j=record(1)
 await j.seal('Feed stalled')
 await j.seal('Left capture')
 j.push(samples[1],frames[1])
 const [row]=await listInterrupted()
 assert.equal(row.reason,'Feed stalled')
 assert.equal(row.count,1)
 assert.equal(await countFrames(),1)
})
test('unsealed recording commits only the first frame and complete batches, hiding them from active-tab readers',async()=>{
 const j=record(9)
 // Simulate a dead page without a final flush. Wait only for queued IDB writes.
 for(let n=0;n<100&&await countFrames()!==6;n++)await new Promise(r=>setTimeout(r,2))
 assert.equal(await countFrames(),6)
 assert.deepEqual(await listInterrupted(),[])
 await expire(j.id)
 const [row]=await listInterrupted()
 assert.equal(row.count,6)
 const recovered=await readInterrupted(row)
 assert.deepEqual(recovered.partial.frames,frames.slice(0,6))
 assert.equal(recovered.reason,'Capture did not commit')
 await j.seal('Source changed')
 await assert.rejects(discardInterrupted(row),/changed/)
 await assert.rejects(readInterrupted(row),/changed/)
 assert.equal((await listInterrupted())[0].count,9)
})
test('normal completion atomically promotes a capture and preserves unrelated drafts',async()=>{
 const a=record(),b=record(2)
 await Promise.all([a.seal(),b.seal('Left capture')])
 assert.equal(await countFrames(),16)
 const saved=take(a.id)
 await saveTake(saved,true)
 assert.deepEqual(await readTake(a.id),saved)
 assert.equal(await countFrames(),2)
 const [d]=await listInterrupted()
 assert.equal(d.id,b.id)
 await discardInterrupted(d)
 assert.equal(await countFrames(),0)
 await assert.rejects(discardInterrupted(d),/changed/)
 assert.deepEqual(await listInterrupted(),[])
 assert.equal((await listQueue()).length,1)
})
test('when the final write aborts even after deleting draft data, the preceding prefix survives',async()=>{
 const j=record()
 await j.seal()
 const original=IDBObjectStore.prototype.put
 IDBObjectStore.prototype.put=function(...args:Parameters<typeof original>){
  if(this.name==='queue'){this.transaction.abort();return {} as ReturnType<typeof original>}
  return original.apply(this,args)
 }
 try{await assert.rejects(saveTake(take(j.id),true),/storage/i)}
 finally{IDBObjectStore.prototype.put=original}
 assert.deepEqual(await listQueue(),[])
 await expire(j.id)
 assert.deepEqual((await readInterrupted((await listInterrupted())[0])).partial.frames,frames)
})
test('one failed batch cannot produce a discontinuous recovered sequence or prevent a full save',async()=>{
 let errors=0
 const j=record(5,()=>{errors++})
 j.push(samples[2],frames[2])
 for(let i=6;i<14;i++)j.push(samples[i],frames[i])
 await j.seal('Frame error')
 assert.equal(errors,1)
 await expire(j.id)
 const [row]=await listInterrupted()
 assert.equal(row.count,1)
 assert.equal(await countFrames(),1)
 assert.deepEqual((await readInterrupted(row)).partial.frames,[frames[0]])
 await saveTake(take(j.id),true)
 assert.equal(await countFrames(),0)
})
test('corrupt pairs cannot be previewed or exported, but can still be discarded',async()=>{
 for(const bad of ['malformed','missing']){
  const j=record(6)
  await j.seal('Frame error')
  await atomic<void>([chunks],'readwrite',(tx,done)=>{
   const store=tx.objectStore(chunks)
   if(bad==='malformed')store.put({id:j.id,index:1,sample:samples[1],jpeg:'https://invalid.example/image'})
   else store.delete([j.id,1])
   done()
  })
  const [d]=await listInterrupted()
  await assert.rejects(readInterrupted(d),/invalid/)
  await discardInterrupted(d)
  assert.equal(await countFrames(),0)
 }
})
test('upgrading an existing version two archive preserves evidence and the metadata projection',async()=>{
 const t=take(),raw=await pack(t)
 await new Promise<void>((resolve,reject)=>{
  const q=indexedDB.open('kinetic-station',2)
  q.onupgradeneeded=()=>{
   q.result.createObjectStore('takes',{keyPath:'id'}).put(t)
   const {frames,...item}=t
   q.result.createObjectStore('queue',{keyPath:'id'}).put({...item,jpegBytes:frames!.join('').length})
  }
  q.onsuccess=()=>{q.result.close();resolve()}
  q.onerror=()=>reject(q.error)
 })
 assert.deepEqual(await listInterrupted(),[])
 assert.equal((await listQueue())[0].id,t.id)
 assert.equal(await pack(await readTake(t.id)),raw)
 assert.equal(await countFrames(),0)
})
