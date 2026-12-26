import test,{beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {makeTake,unpack,pack,type Take} from '../src/archive.ts'
import {listQueue,saveTake,readTake,removeTake,exportIndex} from '../src/storage.ts'
import {homes,bins} from '../src/engine.ts'
import {localCommand} from '../src/domain.ts'

beforeEach(()=>{globalThis.indexedDB=new IDBFactory()})
const name='kinetic-station'
function example(origin:Take['origin']='camera'){
 const samples=Array.from({length:13},(_,i)=>({
  t:i*100,green:homes.green,red:i<6?homes.red:{...homes.red,x:bins.blue.x,y:bins.blue.y}
 }))
 return makeTake({origin,command:{...localCommand('red to blue'),task:{object:'red',bin:'blue'}},samples,
  frames:samples.map((_,i)=>'data:image/jpeg;base64,'+Buffer.alloc(4096,i).toString('base64'))})
}
function approved(t:Take):Take{
 return {...t,review:'accepted',reviewedAt:new Date().toISOString(),audit:{level:'consistent',stable:4,total:4,version:'visual-audit-1',drift95:0,conflicts:0}}
}
function seed(version:number,callback:(store:IDBObjectStore)=>void){
 return new Promise<void>((resolve,reject)=>{
  const request=indexedDB.open(name,version)
  request.onupgradeneeded=()=>request.result.createObjectStore('takes',{keyPath:'id'})
  request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{
   const db=request.result,tx=db.transaction('takes','readwrite')
   callback(tx.objectStore('takes'))
   tx.onabort=()=>reject(tx.error)
   tx.oncomplete=()=>{db.close();resolve()}
  }
 })
}
test('an instruction conflict is inspectable but excluded from new approvals and old accepted indexes',async()=>{
 const take=example()
 take.command.text='Move green into gold.'
 await saveTake(take)
 await assert.rejects(saveTake(approved(take)),/Instruction check failed/)
 assert.equal((await readTake(take.id))?.review,'pending')
 const prior=approved(take)
 assert.equal((await unpack(await pack(prior))).command.text,take.command.text)
 await saveTake({...prior,review:'excluded'})
 assert.equal((await readTake(take.id))?.review,'excluded')
 globalThis.indexedDB=new IDBFactory()
 await seed(1,s=>{s.add(prior)})
 await assert.rejects(exportIndex(),/No index was exported/)
})
test('migrates version one evidence without changing payload checksums',async()=>{
 const a=example(),b=approved(example())
 const raw=await pack(a)
 await seed(1,s=>{s.add(a);s.add(b)})
 const list=await listQueue()
 assert.equal(list.length,2)
 for(const entry of list){
  assert(!Object.hasOwn(entry,'frames'))
  assert.equal(entry.jpegBytes,a.frames!.join('').length)
 }
 assert.equal(await pack(await readTake(a.id)),raw)
 assert.equal((await exportIndex())[0].id,b.id)
})
test('metadata projection stays bounded as encoded imagery grows',async()=>{
 const t=example()
 t.frames=t.frames!.map(()=> 'data:image/jpeg;base64,'+'A'.repeat(200000))
 const list=await saveTake(t)
 assert(list[0].jpegBytes>2_500_000)
 assert(JSON.stringify(list).length<5000)
 const stored=await readTake(t.id)
 assert.deepEqual(stored,t)
 assert.deepEqual(await unpack(await pack(stored)),t)
})
test('concurrent decisions serialize and only one may replace pending',async()=>{
 const t=example()
 await saveTake(t)
 const [a,b]=await Promise.allSettled([saveTake(approved(t)),saveTake({...t,review:'excluded',reviewedAt:new Date().toISOString()})])
 assert.equal([a,b].filter(r=>r.status==='fulfilled').length,1)
 assert.equal((await listQueue())[0].review,(await readTake(t.id)).review)
 await assert.rejects(removeTake(t),/changed/)
 await assert.rejects(saveTake(t),/exists/)
})
test('review cannot silently replace frames or the original command',async()=>{
 const t=example()
 await saveTake(t)
 const swap=structuredClone(t)
 swap.frames!.reverse()
 await assert.rejects(saveTake(approved(swap)),/changed/)
 const edited=structuredClone(t)
 edited.command.text='Another command'
 await assert.rejects(saveTake(approved(edited)),/changed/)
 assert.deepEqual(await readTake(t.id),t)
 assert.deepEqual(await exportIndex(),[])
})
test('deletion atomically removes both copies and stale approval cannot resurrect',async()=>{
 const t=example()
 await saveTake(t)
 assert.deepEqual(await removeTake(t),[])
 await assert.rejects(readTake(t.id),/no longer/)
 await assert.rejects(saveTake(approved(t)),/changed/)
 assert.deepEqual(await listQueue(),[])
})
test('import with a missing ancestor is allowed but cyclic retry links are rejected',async()=>{
 const t=example(),u=example(),v=example()
 t.parent=u.id;u.parent=v.id;v.parent=t.id
 await saveTake(t)
 await saveTake(u)
 await assert.rejects(saveTake(v),/cycle/)
 assert.equal((await listQueue()).length,2)
})
test('accepted export excludes simulations and refuses partial output on missing media',async()=>{
 const a=example(),b=example('test'),c=example('video')
 for(const t of [a,b,c]){await saveTake(t);await saveTake(approved(t))}
 assert.deepEqual((await exportIndex()).map(x=>x.id).sort(),[a.id,c.id].sort())
 await seed(3,s=>s.delete(c.id))
 await assert.rejects(exportIndex(),/missing or invalid/)
 await assert.rejects(readTake(c.id),/no longer/)
})
test('corrupt media cannot be opened even with an apparently valid header',async()=>{
 const t=example()
 await saveTake(t);await saveTake(approved(t))
 await seed(3,s=>s.put({...approved(t),frames:[]}))
 await assert.rejects(readTake(t.id),/failed validation/)
 await assert.rejects(exportIndex(),/missing or invalid/)
})
test('fixture takes work without a JPEG store and remain excluded from exports',async()=>{
 const t=example()
 const fixture={...t,origin:'fixture' as const,scene:'clean' as const,frames:undefined}
 const [row]=await saveTake(fixture)
 assert.equal(row.jpegBytes,0)
 const opened=await readTake(row.id)
 await saveTake(approved(opened))
 assert.equal((await readTake(row.id)).review,'accepted')
 assert.deepEqual(await exportIndex(),[])
})
test('a write that fails during projection cannot commit a partial take',async()=>{
 const {IDBObjectStore}=await import('fake-indexeddb')
 const original=IDBObjectStore.prototype.put
 const t=example()
 IDBObjectStore.prototype.put=function(...args:Parameters<typeof original>){
  if(this.name==='queue'){this.transaction.abort();return {} as ReturnType<typeof original>}
  return original.apply(this,args)
 }
 try{await assert.rejects(saveTake(t),/storage/i)}
 finally{IDBObjectStore.prototype.put=original}
 assert.deepEqual(await listQueue(),[])
 await assert.rejects(readTake(t.id),/no longer/)
})
