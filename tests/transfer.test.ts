import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {evidenceDigest,makeTake,unpack,validate,type Take} from '../src/archive.ts'
import {bins,homes} from '../src/engine.ts'
import {batches,reconcileBatch,transferBatch,type BatchTake,type Receipt} from '../src/transfer.ts'
import {TeamError,type Item} from '../src/workspaceApi.ts'

async function setup(){
 const projectId=randomUUID(),batchId=randomUUID()
 const samples=Array.from({length:15},(_,i)=>({t:i*100,green:homes.green,
  red:i<6?homes.red:{...homes.red,x:bins.blue.x,y:bins.blue.y}}))
 const records=new Map<string,Take>()
 const selected:BatchTake[]=[]
 for(const item of [1,2,3]){
  const t=makeTake({origin:'test',samples,clock:{sourceTime:0,width:640,height:360,startUTC:new Date().toISOString()},
   command:{text:'red to blue',task:{object:'red',bin:'blue'},source:'Local'},
   batch:{id:batchId,item,total:3,durationMs:1400,sha256:String(item).repeat(64)},
   frames:samples.map(()=>`data:image/jpeg;base64,${Buffer.from('test'+item).toString('base64')}`)})
  const reviewed=validate({...t,review:'accepted',reviewedAt:new Date().toISOString(),note:'personal only',
    audit:{version:'visual-audit-1',level:'consistent',stable:4,total:4,conflicts:0,drift95:0}})
  records.set(t.id,reviewed)
  const {frames,...header}=reviewed
  selected.push({...header,jpegBytes:123,evidenceSha256:await evidenceDigest(reviewed),batch:reviewed.batch!})
 }
 const receipts=new Map<string,Receipt>(),sent:Take[]=[],readIds:string[]=[]
 const controller=new AbortController()
 const options={projectId,batchId,consent:true,signal:controller.signal,selected,stop:()=>false,
  update:(id:string,r:Receipt)=>{receipts.set(id,r)}}
 const read=async(id:string)=>{readIds.push(id);return records.get(id)!}
 const item=(take:Take)=>({id:randomUUID(),projectId,takeId:take.id,review:'pending',hold:false} as Item)
 const send=async(body:{bundle:string,confirm:true,batchId:string,projectId:string})=>{
  assert.equal(body.confirm,true);assert.equal(body.batchId,batchId);assert.equal(body.projectId,projectId)
  const take=await unpack(body.bundle)
  sent.push(take)
  return {state:'created' as const,item:item(take)}
 }
 return {options,readIds,controller,records,receipts,sent,io:{read,send},item}
}
test('batch selection and permission are checked before opening evidence',async()=>{
 const {options,io,readIds}=await setup()
 const [first,second]=options.selected
 assert.deepEqual(batches([second,first]).get(options.batchId),[first,second])
 for(const bad of [{consent:false},{batchId:randomUUID()},{projectId:''},{selected:[]},{selected:[first,first]},
   {selected:[first,{...second,batch:{...second.batch,total:4}}]},
   {selected:[first,{...second,batch:{...second.batch,item:1}}]}]){
  await assert.rejects(transferBatch({...options,...bad},io),/Confirm/)
 }
 assert.equal(readIds.length,0)
})
test('each take finishes before its successor opens, and personal review data never reaches the server',async()=>{
 const {options,io,records,readIds,sent,receipts}=await setup()
 const calls:string[]=[]
 const result=await transferBatch(options,{
  read:id=>{calls.push('read');return io.read(id)},
  send:async body=>{calls.push('send');const saved=await io.send(body);calls.push('ack');return saved}
 })
 assert.deepEqual(calls,Array(3).fill(['read','send','ack']).flat())
 assert.deepEqual(result,{shared:3,present:0,attention:0,remaining:0})
 assert.deepEqual(readIds,options.selected.map(x=>x.id))
 for(const t of sent){
  assert.equal(t.review,'pending')
  assert.equal(t.note,'')
  assert.equal(t.reviewedAt,undefined)
  assert.equal(t.audit,undefined)
  assert.equal(records.get(t.id)?.note,'personal only')
  assert.deepEqual(t.frames,records.get(t.id)?.frames)
  assert.equal(receipts.get(t.id)?.state,'created')
 }
})
test('identical captures reconcile across sessions even after team decisions, but conflicting IDs do not',async()=>{
 const {options,io,item,readIds,sent}=await setup()
 await transferBatch(options,io)
 const items:Item[]=[]
 for(const t of sent)items.push({...item(t),review:'excluded',captureSha256:await evidenceDigest(t)})
 items[1].captureSha256='1'.repeat(64)
 delete items[2].captureSha256
 readIds.length=0
 const known=await reconcileBatch(options.selected,items,options.signal,io.read)
 assert.deepEqual(readIds,sent.slice(0,2).map(t=>t.id))
 assert.equal(known[sent[0].id].state,'known')
 assert.match(known[sent[0].id].message,/excluded/)
 assert.equal(known[sent[1].id].state,'conflict')
 assert.equal(known[sent[2].id],undefined)
})
test('a changed local file cannot inherit earlier consent, and a server conflict never counts as shared',async()=>{
 const {options,io,records,sent,receipts}=await setup()
 const [first,second]=options.selected
 records.get(first.id)!.note='changed since selection'
 const result=await transferBatch(options,{...io,send:async body=>{
  const saved=await io.send(body)
  return saved.item.takeId===second.id?{state:'conflict',item:{...saved.item,takeId:randomUUID()}}:saved
 }})
 assert.deepEqual(result,{shared:1,present:0,attention:2,remaining:0})
 assert(!sent.some(t=>t.id===first.id))
 assert.equal(receipts.get(first.id)?.state,'failed')
 assert.equal(receipts.get(second.id)?.state,'conflict')
})
test('a voluntary pause finishes one item, leaving the rest unopened',async()=>{
 const {options,io,readIds,sent}=await setup()
 const result=await transferBatch({...options,stop:()=>sent.length>0},io)
 assert.deepEqual(result,{shared:1,present:0,attention:0,remaining:2})
 assert.equal(readIds.length,1)
})
test('a session change, invalid receipt, aborted read or uncertain response prevents further sharing',async()=>{
 for(const code of [0,401,403,503,429,200,-1]){
  const {options,io,readIds,sent,controller}=await setup()
  const run=transferBatch(options,{
   read:async id=>{const t=await io.read(id);if(code===-1)controller.abort();return t},
   send:async body=>{
    if(code!==200)throw new TeamError('Interrupted',code)
    const result=await io.send(body)
    result.item.projectId=randomUUID()
    return result
   }
  })
  if(code===401||code===403)await assert.rejects(run,TeamError)
  else if(code===-1){await assert.rejects(run,/abort/i);assert.equal(sent.length,0)}
  else assert.deepEqual(await run,{shared:0,present:0,attention:1,remaining:2})
  assert.equal(readIds.length,1)
 }
})
