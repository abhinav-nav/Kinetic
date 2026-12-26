import test,{beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {unzipSync,strFromU8} from 'fflate'
import {makeTake,unpack,type Take} from '../src/archive.ts'
import {saveTake,readTake,removeTake} from '../src/storage.ts'
import {createQAReport,readQAReport} from '../src/qa.ts'
import {verifyFiles} from '../src/reconcile.ts'
import {writeDelivery,fileDestination,memoryDestination,type Destination} from '../src/delivery.ts'
import {localCommand} from '../src/domain.ts'
import {homes,bins} from '../src/engine.ts'

beforeEach(()=>{globalThis.indexedDB=new IDBFactory()})
const ctrl=()=>new AbortController()
function example(origin:Take['origin']='camera',item?:number,id=crypto.randomUUID()){
 const samples=Array.from({length:13},(_,i)=>({
  t:i*100,green:homes.green,red:i<6?homes.red:{...homes.red,x:bins.blue.x,y:bins.blue.y}
 }))
 const task={object:'red' as const,bin:'blue' as const}
 return makeTake({
  samples,origin,command:{...localCommand('red to blue'),task},
  frames:samples.map((_,i)=>'data:image/jpeg;base64,'+Buffer.alloc(1024,i).toString('base64')),
  clock:{width:640,height:360,startUTC:new Date().toISOString(),sourceTime:0},
  ...(item?{batch:{id,item,total:3,sha256:String(item).repeat(64),durationMs:1300}}:{})
 })
}
function accepted(t:Take):Take{
 return {...t,review:'accepted',reviewedAt:new Date().toISOString(),note:'Checked by reviewer',
  audit:{version:'visual-audit-1',level:'consistent',stable:4,total:4,drift95:0,conflicts:0}}
}
async function saveAccepted(t:Take){await saveTake(t);await saveTake(accepted(t))}
function spy(){
 let aborted=false,closed=false,writes=0
 const destination:Destination={
  async write(){writes++},async close(){closed=true;return undefined},async abort(){aborted=true}
 }
 return {destination,state:()=>({aborted,closed,writes})}
}

test('accepted delivery filters both full evidence and its companion reports, including for mixed batches',async()=>{
 const batch=crypto.randomUUID()
 const good=example('video',1,batch),demo=example('test',2,batch),pending=example('video',3,batch)
 await saveAccepted(good);await saveAccepted(demo);await saveTake(pending);await saveAccepted(example())
 const source=await createQAReport(batch)
 const result=await writeDelivery(source,'accepted',memoryDestination(),ctrl().signal)
 const files=unzipSync(new Uint8Array(await result.blob!.arrayBuffer()))
 assert.equal(result.count,1)
 assert.equal(result.bytes,result.blob!.size)
 assert.deepEqual(Object.keys(files).sort(),['README.txt','evidence/'+good.id+'.kinetic.json','review.qa.html','review.qa.json'])
 const qa=await readQAReport(strFromU8(files['review.qa.json']))
 assert.equal(qa.rows.length,1)
 assert.equal(qa.sha256,result.sha256)
 assert.notEqual(qa.sha256,source.sha256)
 assert.deepEqual(qa.eligibleIds,[good.id])
 assert.equal(qa.simulations.total,0)
 assert.equal(qa.recorded.pending,0)
 assert.deepEqual(qa.batches[0].absent,[2,3])
 const contents=Object.values(files).map(buf=>strFromU8(buf)).join(' ')
 assert(!contents.includes(demo.id)&&!contents.includes(pending.id))
 assert(contents.includes('Accepted recordings only'))
 assert(contents.includes(source.sha256))
 assert.deepEqual(await unpack(strFromU8(files['evidence/'+good.id+'.kinetic.json'])),await readTake(good.id))
 assert.equal(source.rows.length,3)
 const bundled=new File([Uint8Array.from(files['evidence/'+good.id+'.kinetic.json'])],'received.kinetic.json')
 assert((await verifyFiles(qa,[bundled])).ok)
 assert((await verifyFiles(source,[bundled],true)).ok)
 const fullCheck=await verifyFiles(source,[bundled])
 assert(!fullCheck.ok)
 assert.deepEqual(fullCheck.missing,[pending.id,demo.id].sort())
})

test('recipient file verification identifies bad selections and respects cancellation',async()=>{
 const a=example('video');await saveAccepted(a)
 const source=await createQAReport()
 const result=await verifyFiles(source,[new File(['{}'],'test.kinetic.json'),new File(['unreadable'],'notes.txt')])
 assert.deepEqual(result.unreadablePositions,[1,2])
 assert.deepEqual(result.missing,[a.id])
 assert(!result.ok)
 const c=ctrl();c.abort()
 await assert.rejects(verifyFiles(source,[],false,{signal:c.signal}),{name:'AbortError'})
})

test('full copy preserves pending, excluded and simulated records and is reproducible across chunk boundaries',async()=>{
 const a=example('video'),b=example('test')
 a.frames=a.frames!.map((_,i)=>'data:image/jpeg;base64,'+Buffer.alloc(90000,i).toString('base64'))
 await saveTake(a);await saveTake(b);await saveTake({...b,review:'excluded',reviewedAt:new Date().toISOString()})
 const source=await createQAReport()
 const pack=async()=>new Uint8Array(await (await writeDelivery(source,'all',memoryDestination(),ctrl().signal)).blob!.arrayBuffer())
 const raw=await pack()
 assert.deepEqual(await pack(),raw)
 const files=unzipSync(raw)
 assert.deepEqual(await readQAReport(strFromU8(files['review.qa.json'])),source)
 for(const row of source.rows){
  const bundle=strFromU8(files['evidence/'+row.id+'.kinetic.json'])
  assert.equal(JSON.parse(bundle).sha256,row.evidenceSha256)
  assert.deepEqual(await unpack(bundle),await readTake(row.id))
 }
 assert.equal((await readTake(a.id)).review,'pending')
})
test('a shift to a different review state, missing take or damaged report stops the whole export',async()=>{
 const t=example();await saveTake(t)
 const report=await createQAReport()
 await saveTake(accepted(t))
 const out=spy()
 await assert.rejects(writeDelivery(report,'all',out.destination,ctrl().signal),/changed/)
 assert.deepEqual(out.state(),{aborted:true,closed:false,writes:0})
 const current=await createQAReport()
 await removeTake(await readTake(t.id))
 await assert.rejects(writeDelivery(current,'accepted',memoryDestination(),ctrl().signal),/no longer/)
 await assert.rejects(writeDelivery({...report,sha256:'0'.repeat(64)},'all',memoryDestination(),ctrl().signal),/Invalid QA/)
})
test('the final comparison catches changes to already-packed evidence and new records before commit',async()=>{
 for(const mutation of ['review','insert']){
  const t=example()
  await saveTake(t)
  const report=await createQAReport(),out=spy()
  const write=out.destination.write
  let changed=false
  out.destination.write=async chunk=>{
   await write(chunk)
   if(!changed){
    changed=true
    if(mutation==='review')await saveTake(accepted(t))
    else await saveTake(example())
   }
  }
  await assert.rejects(writeDelivery(report,'all',out.destination,ctrl().signal),/changed/)
  assert(out.state().writes>0)
  assert(out.state().aborted&&!out.state().closed)
 }
})
test('cancellation, simulated-only requests and limited memory never finalize incomplete output',async()=>{
 await saveTake(example('test'))
 const report=await createQAReport()
 await assert.rejects(writeDelivery(report,'accepted',memoryDestination(),ctrl().signal),/No accepted/)
 await assert.rejects(writeDelivery(report,'all',memoryDestination(10),ctrl().signal),/buffer full/)
 const out=spy(),controller=ctrl()
 out.destination.write=async()=>controller.abort()
 await assert.rejects(writeDelivery(report,'all',out.destination,controller.signal),{name:'AbortError'})
 assert(out.state().aborted&&!out.state().closed)
})
test('direct saving refuses existing content, awaits each write, and aborts a failed stream',async()=>{
 await saveAccepted(example())
 const report=await createQAReport()
 let opens=0,closed=0,aborts=0,writing=false,fail=false,size=10
 const chunks:Uint8Array[]=[]
 const handle={getFile:async()=>({size}),createWritable:async()=>{
  opens++
  return {
   write:async(data:Uint8Array)=>{
    if(fail)throw Error('Disk full')
    assert(!writing);writing=true;await new Promise(r=>setImmediate(r));chunks.push(data);writing=false
   },
   close:async()=>{closed++},abort:async()=>{aborts++}
  }
 }} as unknown as FileSystemFileHandle
 await assert.rejects(fileDestination(handle),/existing file/)
 assert.equal(opens,0)
 size=0
 const stream=await writeDelivery(report,'accepted',await fileDestination(handle),ctrl().signal)
 assert.equal(stream.blob,undefined)
 assert.equal(stream.bytes,Buffer.concat(chunks).length)
 assert.equal(Object.keys(unzipSync(Buffer.concat(chunks))).length,4)
 assert.equal(closed,1)
 fail=true
 await assert.rejects(writeDelivery(report,'all',await fileDestination(handle),ctrl().signal),/Disk full/)
 assert.equal(aborts,1)
 assert.equal(closed,1)
})
