import {beforeEach,test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {IDBFactory} from 'fake-indexeddb'
import {makeTake,pack,type Take} from '../src/archive.ts'
import {compareReports,createQAReport,readQAReport} from '../src/qa.ts'
import {qaHtml} from '../src/qaHtml.ts'
import {atomic,saveTake,readTake,listQueue,removeTake,exportIndex} from '../src/storage.ts'
import {verifyDelivery} from '../scripts/verify-qa.ts'
import {homes,bins} from '../src/engine.ts'

beforeEach(()=>{globalThis.indexedDB=new IDBFactory()})
const clock={startUTC:'2026-12-25T16:12:01.000Z',sourceTime:0,width:640,height:360}
function take(origin:'test'|'camera'|'video'='camera',item?:number,batchId=crypto.randomUUID(),source='a'){
 const samples=Array.from({length:13},(_,i)=>({
  t:i*100,green:homes.green,red:i<6?homes.red:{...homes.red,x:bins.blue.x,y:bins.blue.y}
 }))
 const batch=item?{id:batchId,item,total:4,sha256:source.repeat(64),durationMs:1300}:undefined
 return makeTake({origin,samples,clock,batch,command:{text:'private instruction <script>doBad()</script>',task:{object:'red',bin:'blue'},
  source:'Sarvam',gloss:'private gloss',words:[{text:'private word',start:0,end:.31}]},
  frames:samples.map((_,i)=>'data:image/jpeg;base64,'+Buffer.alloc(160,i+1).toString('base64'))})
}
function accepted(t:Take):Take{
 return {...t,review:'accepted',reviewedAt:new Date().toISOString(),note:'private note',
  audit:{version:'visual-audit-1',level:'consistent',drift95:0,conflicts:0,stable:4,total:4}}
}
const store=async(t:Take)=>{await saveTake(t);await saveTake(accepted(t))}
async function alter(store:string,id:string,edit:(value:any)=>void){
 await atomic<void>([store],'readwrite',(tx,done)=>{
  const table=tx.objectStore(store),get=table.get(id)
  get.onsuccess=()=>{const row=get.result;edit(row);table.put(row);done()}
 })
}
test('report uses exact bundle digests, separates simulations and excludes free text and media',async()=>{
 const a=take(),b=take('test'),c=take('video')
 await store(a);await store(b);await saveTake(c)
 const report=await createQAReport()
 assert.deepEqual(report.eligibleIds,[a.id])
 assert.equal(report.recorded.total,2)
 assert.equal(report.recorded.pending,1)
 assert.equal(report.simulations.accepted,1)
 assert.equal(report.uncheckedHistory,0)
 const raw=JSON.stringify(report)
 assert.doesNotMatch(raw,/private|doBad|data:image|words|note|gloss/)
 assert.deepEqual(await readQAReport(raw),report)
 const html=qaHtml(report)
 assert.doesNotMatch(html,/private|doBad|data:image|<script|javascript:|http:/)
 assert.match(html,/Simulations · excluded/)
 assert(html.includes(report.sha256))
 for(const row of report.rows){
  assert.equal(row.evidenceSha256,JSON.parse(await pack(await readTake(row.id))).sha256)
 }
})
test('batch receipt accounts for absent positions, outside-scope parents and repeated files',async()=>{
 const group=crypto.randomUUID(),a=take('video',3,group),b=take('test',1,group,'b')
 await store(a);await saveTake(b)
 const other=take('video',1),orphan={...take('camera'),parent:crypto.randomUUID()}
 await store(other);await saveTake(orphan)
 const report=await createQAReport(group)
 assert.deepEqual(report.rows.map(r=>r.batch?.item),[1,3])
 assert.deepEqual(report.batches,[{id:group,total:4,saved:2,absent:[2,4]}])
 assert.deepEqual(report.eligibleIds,[a.id])
 assert.equal(report.recorded.repeatedInputs,0)
 const all=await createQAReport()
 assert.deepEqual(all.missingParents,[orphan.id])
 assert.equal(all.recorded.repeatedInputs,1)
 assert.throws(()=>compareReports(report,all),/same batch/)
 await saveTake(take('video',3,group,'c'))
 await assert.rejects(createQAReport(group),/Conflicting/)
})
test('same-size frame replacement is rejected before reading, index export and QA report',async()=>{
 const t=take()
 await store(t)
 await alter('takes',t.id,r=>r.frames.reverse())
 await assert.rejects(readTake(t.id),/Checksum/)
 await assert.rejects(exportIndex(),/missing or invalid/)
 await assert.rejects(createQAReport(),/invalid evidence/)
})
test('the report fails closed on projection drift and missing records',async()=>{
 const t=take();await store(t)
 await alter('queue',t.id,r=>r.review='pending')
 await assert.rejects(createQAReport(),/invalid evidence/)
 await atomic<void>(['takes'],'readwrite',(tx,done)=>{tx.objectStore('takes').delete(t.id);done()})
 await assert.rejects(createQAReport(),/invalid evidence/)
})
test('legacy rows without a digest are identified, and a new review binds the checksum',async()=>{
 const t=take();await saveTake(t)
 await alter('queue',t.id,r=>delete r.evidenceSha256)
 const report=await createQAReport()
 assert.equal(report.uncheckedHistory,1)
 assert.equal(report.rows[0].integrity,'first-check')
 assert.deepEqual(await readTake(t.id),t)
 await saveTake(accepted(t))
 assert.equal((await createQAReport()).uncheckedHistory,0)
 assert.match((await listQueue())[0].evidenceSha256!,/^[a-f0-9]{64}$/)
})
test('rebuild detects decision changes, additions and deletions without altering the original snapshot',async()=>{
 const a=take(),b=take('video'),c=take(),d=take()
 await saveTake(a);await saveTake(b);await store(c)
 const before=await createQAReport()
 await saveTake(accepted(a));await removeTake(b);await saveTake(d)
 const after=await createQAReport()
 assert.deepEqual(compareReports(before,after),{added:[d.id],missing:[b.id],changed:[a.id],unchanged:1})
 assert.deepEqual(before.eligibleIds,[c.id])
 await assert.rejects(readQAReport(JSON.stringify({...before,eligibleIds:[]})),/Invalid/)
 await assert.rejects(readQAReport(JSON.stringify({...before,sha256:'0'.repeat(64)})),/Invalid/)
 await assert.rejects(readQAReport(JSON.stringify({...before,rows:before.rows.map(r=>({...r,note:'unexpected'}))})),/Invalid/)
})
test('a cancelled or empty snapshot does not claim any verification',async()=>{
 await assert.rejects(createQAReport(),/No saved takes/)
 await saveTake(take())
 const c=new AbortController();c.abort()
 await assert.rejects(createQAReport(null,c.signal),/cancelled/)
})
test('the offline delivery check rejects changed decisions, unknown, repeated, missing or unreadable files',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'kinetic-qa-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const a=take(),b=take('test')
 await store(a);await saveTake(b)
 const path=join(dir,'qa.json'),p=join(dir,'camera.kinetic.json'),q=join(dir,'test.kinetic.json')
 await writeFile(path,JSON.stringify(await createQAReport()))
 await writeFile(p,await pack(await readTake(a.id)))
 assert.equal((await verifyDelivery(path,dir,true)).ok,true)
 assert.deepEqual((await verifyDelivery(path,dir)).missing,[b.id])
 await writeFile(q,await pack(b))
 assert.equal((await verifyDelivery(path,dir)).ok,true)
 assert.deepEqual((await verifyDelivery(path,dir,true)).extra,[b.id])
 await writeFile(p,await pack(a))
 assert.deepEqual((await verifyDelivery(path,dir)).changed,[a.id])
 await writeFile(q,await pack(a))
 assert.deepEqual((await verifyDelivery(path,dir)).duplicate,[a.id])
 await writeFile(q,'unreadable file')
 assert.equal((await verifyDelivery(path,dir)).unreadable,1)
})
test('an accepted-only directory can never pass with zero eligible records',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'kinetic-empty-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 await store(take('test'))
 const path=join(dir,'qa.json')
 await writeFile(path,JSON.stringify(await createQAReport()))
 const result=await verifyDelivery(path,dir,true)
 assert.equal(result.expected,0)
 assert.equal(result.ok,false)
})
