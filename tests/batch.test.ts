import {test,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {loadImage,createCanvas} from '@napi-rs/canvas'
import {makeSequence,type Condition} from '../scripts/registration-scenes.ts'
import {auditPixels} from '../src/forensics.ts'
import {checkCoverage,runBatch,confirmed,nextBatchTake,type FileEvidence} from '../src/batch.ts'
import {pack,unpack,validate,type Take} from '../src/archive.ts'
import {localCommand} from '../src/domain.ts'
import {insights} from '../src/insights.ts'
import {saveTake,listQueue,exportIndex,readTake} from '../src/storage.ts'

beforeEach(()=>{globalThis.indexedDB=new IDBFactory()})
const cmd={...localCommand('red to blue'),text:'private transcript',source:'Sarvam' as const,
 words:[{text:'private word',start:.1,end:.4}],check:{choice:'supported' as const,ms:8,probabilities:{supported:.98,contradicted:.01,unclear:.01}}}
const file=(n:number)=>new File([new Uint8Array([n])],'private customer '+n+'.mp4')
const signal=()=>new AbortController().signal
async function evidence(condition:Condition='Fixed mat'):Promise<FileEvidence>{
 const {input}=await makeSequence(condition)
 return {frames:input.frames!,samples:input.samples,clock:{startUTC:new Date().toISOString(),sourceTime:0,width:640,height:360},durationMs:1900}
}
function adapter(e:FileEvidence):Parameters<typeof runBatch>[4]{
 return {
  example:async()=>false,read:async()=>e,
  audit:async(take,signal,progress)=>{
   const ctx=createCanvas(640,360).getContext('2d')
   return auditPixels(take,async i=>{
    ctx.drawImage(await loadImage(take.frames![i]),0,0)
    return ctx.getImageData(0,0,640,360)
   },{signal,progress})
  },
  save:async t=>{await saveTake(t)}
 }
}
test('a mixed set preserves speech provenance, separates scopes and holds a shifted mat despite ready motion',async()=>{
 const steady=await evidence(),shift=await evidence('Horizontal translation')
 const io=adapter(steady),order:string[]=[]
 io.example=async file=>file.name.includes('2')
 io.read=async f=>{order.push('open');return f.name.includes('2')?shift:steady}
 io.complete=row=>order.push(row.state)
 const report=await runBatch([file(1),file(2),file(1),file(3)],cmd,false,signal(),io)
 assert.deepEqual(order,['open','review','open','hold','duplicate','open','review'])
 assert.equal(report.summary.uploads.saved,2)
 assert.equal(report.summary.simulations.hold,1)
 assert.equal(report.rows[2].matchedItem,1)
 assert.equal(report.rows[1].result?.status,'ready')
 assert.equal(report.rows[1].audit?.registration?.state,'shift')
 assert(!/private|jpeg|data:image/i.test(JSON.stringify(report)))
 assert.equal(report.languageCheck,'supported')
 const q=await listQueue()
 assert.equal(q.length,3)
 assert(q.every(r=>r.review==='pending'&&r.batch?.id===report.id&&!('frames' in r)))
 const second=q.find(t=>t.batch!.item===2)!
 assert.equal(nextBatchTake(q,second)?.batch?.item,4)
 const fourth=q.find(t=>t.batch!.item===4)!
 assert.equal(nextBatchTake(q,fourth)?.batch?.item,1)
 assert.equal(nextBatchTake(q,{...second,batch:undefined}),undefined)
 assert.equal(insights(q,'simulated').groups[0].cause,'alignment')
 assert.deepEqual(await exportIndex(),[])
 const take=await readTake(report.rows[0].takeId!)
 assert.equal(take.command.words?.[0].text,'private word')
 assert.equal(take.batch?.item,1)
 assert.deepEqual(await unpack(await pack(take)),take)
 await saveTake({...take,review:'accepted',reviewedAt:new Date().toISOString()})
 assert.equal(nextBatchTake(await listQueue(),fourth)?.batch?.item,2)
 const [marked]=await exportIndex()
 assert.equal(marked.batch?.sha256,take.batch?.sha256)
 assert(!JSON.stringify(marked).includes('private'))
})
test('a failed save cannot invalidate a retry, count as success or leak a local error',async()=>{
 const io=adapter(await evidence())
 let attempt=0
 io.save=async t=>{
  if(!attempt++)throw Error('/private/directory/customer.mov')
  await saveTake(t)
 }
 const r=await runBatch([file(1),file(1),file(1)],cmd,true,signal(),io)
 assert.deepEqual(r.rows.map(x=>x.state),['error','review','duplicate'])
 assert.equal(r.rows[2].matchedItem,2)
 assert(!JSON.stringify(r).includes('private'))
 assert.equal(r.summary.simulations.saved,1)
 assert.equal(r.summary.uploads.saved,0)
})
test('aborting during analysis discards the active clip and never opens later inputs',async()=>{
 const ctrl=new AbortController(),io=adapter(await evidence())
 let count=0
 io.progress=p=>{if(p.stage==='Verifying JPEGs'&&p.fraction>0){count++;ctrl.abort()}}
 const r=await runBatch([file(1),file(2)],cmd,false,ctrl.signal,io)
 assert.equal(count,1)
 assert.equal(r.summary.stopped,2)
 assert.equal((await listQueue()).length,0)
})
test('stop during an archive transaction still accounts for committed work',async()=>{
 const ctrl=new AbortController(),io=adapter(await evidence())
 io.save=async t=>{ctrl.abort();await saveTake(t)}
 const r=await runBatch([file(1),file(2)],cmd,false,ctrl.signal,io)
 assert.equal(r.summary.uploads.saved,1)
 assert.equal(r.summary.stopped,1)
 assert.equal((await listQueue()).length,1)
})
test('conflicting or absent tasks, large selections and partial frame coverage fail before saving',async()=>{
 const e=await evidence(),io=adapter(e)
 assert(!confirmed({...cmd,task:null}))
 assert(!confirmed({...cmd,text:'Green to gold and then red to blue.'}))
 const conflict={...cmd,check:{...cmd.check,choice:'contradicted' as const}}
 await assert.rejects(runBatch([file(1)],conflict,false,signal(),io),/supported/)
 await assert.rejects(runBatch(Array(25).fill(file(1)),cmd,true,signal(),io),/24/)
 assert.throws(()=>checkCoverage({...e,durationMs:12001}),/duration/)
 assert.throws(()=>checkCoverage({...e,durationMs:2400}),/missing/)
 assert.throws(()=>checkCoverage({...e,samples:e.samples.slice(5),frames:e.frames.slice(5)}),/missing/)
 assert.throws(()=>checkCoverage({...e,frames:[]}),/sequence/)
 io.read=async()=>({...e,durationMs:2400})
 const r=await runBatch([file(1),new File([],'private')],cmd,false,signal(),io)
 assert.equal(r.summary.errors,2)
 assert.equal((await listQueue()).length,0)
})
test('an audit from another recording cannot be attached and malformed batch metadata cannot import',async()=>{
 const io=adapter(await evidence()),original=io.audit
 io.audit=async(...args)=>({...await original(...args),id:crypto.randomUUID()})
 const r=await runBatch([file(1)],cmd,false,signal(),io)
 assert.equal(r.summary.errors,1)
 assert.equal((await listQueue()).length,0)
 const good=await runBatch([file(2)],cmd,true,signal(),{...io,audit:original})
 const t:Take=await readTake(good.rows[0].takeId!)
 assert.throws(()=>validate({...t,batch:{...t.batch!,item:2}}),/provenance/)
 assert.throws(()=>validate({...t,batch:{...t.batch!,durationMs:11000}}),/coverage/)
 assert.throws(()=>validate({...t,origin:'camera'}),/provenance/)
 assert.throws(()=>validate({...t,parent:crypto.randomUUID()}),/provenance/)
})
