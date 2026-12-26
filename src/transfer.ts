import {evidenceDigest,pack,validate,type Take} from './archive.ts'
import {maxClips} from './batch.ts'
import {readTake,type QueueEntry} from './storage.ts'
import {team,TeamError,type Item,type Responses} from './workspaceApi.ts'

export type BatchTake=QueueEntry&{batch:NonNullable<QueueEntry['batch']>}
type Result=Responses['transfer']
export type Receipt={state:Result['state']|'known'|'failed'|'sending',message:string,itemId?:string}
type IO={
 read:(id:string)=>Promise<Take>
 send:(body:{projectId:string,batchId:string,bundle:string,confirm:true},signal:AbortSignal)=>Promise<Result>
}
const defaults:IO={read:readTake,send:(body,signal)=>team('transfer',body,signal)}
export function batches(rows:QueueEntry[]){
 const groups=new Map<string,BatchTake[]>()
 for(const r of rows){
  if(!r.batch)continue
  const batch=groups.get(r.batch.id)??[]
  batch.push(r as BatchTake)
  groups.set(r.batch.id,batch)
 }
 for(const group of groups.values())group.sort((a,b)=>a.batch.item-b.batch.item)
 return groups
}

// Bind consent to the exact saved evidence shown in the selection. A review,
// deletion or reimport in another tab must never change what gets shared.
async function capture(row:BatchTake,read:IO['read']){
 const take=await read(row.id)
 if(!row.evidenceSha256||take.id!==row.id||take.batch?.id!==row.batch.id||
    take.batch.item!==row.batch.item||take.batch.total!==row.batch.total||
    await evidenceDigest(take)!==row.evidenceSha256)throw Error('Local recording changed.')
 // Reviewer notes remain private. Server approval and audit always start over.
 return validate({...take,review:'pending',reviewedAt:undefined,note:'',audit:undefined})
}

function status(item:Item){
 if(item.review!=='pending')return 'Team '+item.review
 return item.hold?'Team hold':item.audit==='inspect'?'Inspection required':'Ready for team review'
}
// Resume after reload by comparing a hash of the original capture, excluding
// all personal and team review metadata. No evidence leaves the browser here.
export async function reconcileBatch(rows:BatchTake[],items:Item[],signal:AbortSignal,read=readTake){
 const receipts:Record<string,Receipt>={}
 const byTake=new Map(items.map(x=>[x.takeId,x]))
 for(const row of rows){
  signal.throwIfAborted()
  const item=byTake.get(row.id)
  if(!item?.captureSha256)continue
  try{
   const digest=await evidenceDigest(await capture(row,read))
   receipts[row.id]=digest===item.captureSha256?
    {state:'known',itemId:item.id,message:status(item)}:
    {state:'conflict',itemId:item.id,message:'Same ID, different recording. Check the project copy.'}
  }catch{receipts[row.id]={state:'failed',message:'Local evidence changed. Reload before sharing.'}}
 }
 signal.throwIfAborted()
 return receipts
}

type Options={projectId:string,batchId:string,selected:BatchTake[],consent:boolean,signal:AbortSignal,
 stop:()=>boolean,update:(id:string,receipt:Receipt)=>void}
export async function transferBatch(options:Options,io=defaults){
 const {projectId,batchId,selected,consent,signal,stop,update}=options
 if(!consent||!projectId||!batchId||!selected.length||selected.length>maxClips||
  selected.some(r=>r.batch.id!==batchId||r.batch.total!==selected[0].batch.total)||
  new Set(selected.map(r=>r.id)).size!==selected.length||
  new Set(selected.map(r=>r.batch.item)).size!==selected.length)
  throw Error('Confirm a selection from a single video batch.')
 const totals={shared:0,present:0,attention:0,remaining:selected.length}
 for(const row of selected){
  signal.throwIfAborted()
  if(stop())break
  update(row.id,{state:'sending',message:'Checking local evidence'})
  let bundle:string
  try{bundle=await pack(await capture(row,io.read))}
  catch{
   signal.throwIfAborted()
   update(row.id,{state:'failed',message:'Local evidence changed or unavailable. Reload before retrying.'})
   totals.attention++;totals.remaining--;continue
  }
  signal.throwIfAborted()
  update(row.id,{state:'sending',message:'Station measuring pixels'})
  try{
   const {state,item}=await io.send({projectId,batchId,bundle,confirm:true},signal)
   signal.throwIfAborted()
   if(!item?.id||item.projectId!==projectId||!['present','created','conflict'].includes(state)||
    (state!=='conflict'&&item.takeId!==row.id))throw Error('Unrecognized receipt')
   if(state==='conflict'){
    totals.attention++
    update(row.id,{state,itemId:item.id,message:'ID, clip or images already used. Check the project copy.'})
   }else{
    if(state==='present')totals.present++
    else totals.shared++
    update(row.id,{state,itemId:item.id,message:status(item)})
   }
   totals.remaining--
  }catch(e){
   signal.throwIfAborted()
   const code=e instanceof TeamError?e.status:0
   const refused=code===422||code===413||code===400
   update(row.id,{state:'failed',message:refused?'Station rejected the evidence. Check the local take.':
    code===401||code===403?'Access interrupted. Sign in with an operator or owner account.':
    'No confirmation. Retry to check whether the station saved this take.'})
   totals.attention++;totals.remaining--
   if(code===401||code===403)throw e
   // A lost response can hide a successful commit. Pause before another
   // transfer. A retry can acknowledge that record without a second insertion.
   if(!refused)break
  }
 }
 return totals
}
