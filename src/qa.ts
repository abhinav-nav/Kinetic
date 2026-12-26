import {z} from 'zod'
import {digest,type Take} from './archive.ts'
import {policy} from './engine.ts'
import {causes,primaryCause,visibility,type Cause} from './insights.ts'
import {verifiedRows} from './storage.ts'
import {requireContinuity} from './continuity.ts'

const id=z.string().uuid(),stamp=z.iso.datetime(),n=z.number().int().nonnegative()
const hash=z.string().regex(/^[a-f0-9]{64}$/)
const entry=z.strictObject({
 id,created:stamp,origin:z.enum(['video','camera','test','fixture']),
 parent:id.nullable(),batch:z.strictObject({id,item:n.min(1).max(24),total:n.min(1).max(24),
  sha256:hash,durationMs:n.min(1).max(policy.timeout)}).nullable(),
 task:z.strictObject({object:z.enum(['red','green']),bin:z.enum(['blue','gold'])}),
 commandSource:z.enum(['Sarvam','Local','Fixture']),calibrated:z.boolean(),
 samples:n.min(1).max(320),durationMs:n.max(60000),
 motion:z.enum(['ready','block','bin','review']),onsetMs:n,decisionMs:n,
 visibilityLossMs:n,unsampledMs:n,missingWindows:n,
 review:z.enum(['pending','accepted','excluded']),reviewedAt:stamp.nullable(),
 cause:z.enum(Object.keys(causes) as [Cause,...Cause[]]).nullable(),
 visual:z.enum(['consistent','inspect','discrepancy']).nullable(),
 alignment:z.enum(['stable','shift','transient','unknown']).nullable(),
 peakShiftPx:z.number().nonnegative().nullable(),
 evidenceSha256:hash,integrity:z.enum(['matched','first-check'])
})
export type QAEntry=z.infer<typeof entry>
export type QAReport=Awaited<ReturnType<typeof report>>
export const maxReportSize=16*1024*1024

// Positive allowlist. Keep notes, source phrases, speech, words, frame data
// and raw tracks out of the handoff, even if future takes gain more fields.
export function measurements(t:Take){
 requireContinuity(t)
 const loss=visibility(t.samples,t.result.at)
 return {
  id:t.id,created:t.created,origin:t.origin,parent:t.parent??null,batch:t.batch??null,
  task:t.command.task,commandSource:t.command.source,calibrated:!!t.calibration,
  samples:t.samples.length,durationMs:t.samples.at(-1)!.t,
  motion:t.result.status,onsetMs:t.result.onset,decisionMs:t.result.at,
  visibilityLossMs:loss.lostMs,unsampledMs:loss.unknownMs,missingWindows:loss.windows.length,
  review:t.review,reviewedAt:t.reviewedAt??null,cause:primaryCause(t),
  visual:t.audit?.level??null,alignment:t.audit?.registration?.state??null,
  peakShiftPx:t.audit?.registration?.peakPx??null
 }
}
export function simulated(row:QAEntry){return row.origin==='test'||row.origin==='fixture'}
function aggregate(rows:QAEntry[]){
 const count=(fn:(r:QAEntry)=>boolean)=>rows.filter(fn).length
 const sum=(fn:(r:QAEntry)=>number)=>rows.reduce((a,r)=>a+fn(r),0)
 const sources=new Set<string>()
 let repeatedInputs=0
 for(const r of rows){
  if(!r.batch)continue
  if(sources.has(r.batch.sha256))repeatedInputs++
  sources.add(r.batch.sha256)
 }
 return {
  total:rows.length,accepted:count(r=>r.review==='accepted'),pending:count(r=>r.review==='pending'),
  excluded:count(r=>r.review==='excluded'),motionReady:count(r=>r.motion==='ready'),
  auditHolds:count(r=>r.visual==='discrepancy'),auditMissing:count(r=>r.visual===null),
  alignmentHolds:count(r=>r.alignment==='shift'),repeatedInputs,
  visibilityLossMs:sum(r=>r.visibilityLossMs),unsampledMs:sum(r=>r.unsampledMs),
  causes:Object.keys(causes).map(cause=>({cause,count:count(r=>r.cause===cause)})).filter(c=>c.count>0)
 }
}
function coverage(rows:QAEntry[]){
 const batches=new Map<string,{total:number,items:Set<number>,task:string,hashes:Set<string>}>()
 for(const {batch:b,task} of rows){
  if(!b)continue
  const key=task.object+'-'+task.bin
  const group=batches.get(b.id)??{total:b.total,items:new Set<number>(),task:key,hashes:new Set<string>()}
  if(b.item>b.total||group.total!==b.total||group.task!==key||group.items.has(b.item)||group.hashes.has(b.sha256))
   throw Error('Conflicting batch records. Resolve duplicate positions, files or task labels first.')
  group.items.add(b.item);group.hashes.add(b.sha256);batches.set(b.id,group)
 }
 return Array.from(batches,([id,{total,items}])=>({id,total,saved:items.size,
  absent:Array.from({length:total},(_,i)=>i+1).filter(index=>!items.has(index))}))
}
async function report(rows:QAEntry[],batchId:string|null,created:string){
 const ids=new Set(rows.map(r=>r.id))
 if(ids.size!==rows.length)throw Error('Duplicate take ID in report.')
 if(!rows.length)throw Error('No saved takes in this selection.')
 for(const row of rows){
  if(batchId&&row.batch?.id!==batchId)throw Error('Take is outside the selected batch.')
  if(row.onsetMs>row.decisionMs||row.decisionMs>row.durationMs)throw Error('Invalid decision timeline.')
  if(row.review==='accepted'&&(row.motion!=='ready'||(!simulated(row)&&(!row.visual||row.visual==='discrepancy'||row.alignment==='shift'))))
   throw Error('An approval has inconsistent evidence.')
 }
 const recorded=rows.filter(r=>!simulated(r)),simulations=rows.filter(simulated)
 const payload={
  version:'kinetic.qa.v1' as const,policy:policy.version,created,batchId,
  recorded:aggregate(recorded),simulations:aggregate(simulations),
  eligibleIds:recorded.filter(r=>r.review==='accepted').map(r=>r.id),
  uncheckedHistory:rows.filter(r=>r.integrity==='first-check').length,
  missingParents:rows.filter(r=>r.parent&&!ids.has(r.parent)).map(r=>r.id),
  batches:coverage(rows),rows
 }
 const json=JSON.stringify(payload)
 if(new TextEncoder().encode(json).byteLength>maxReportSize-128)throw Error('Report exceeds 16 MiB. Select one batch.')
 return {...payload,sha256:await digest(json)}
}
export async function createQAReport(batchId:string|null=null,signal?:AbortSignal){
 const created=new Date().toISOString()
 const items=await verifiedRows(row=>!batchId||row.batch?.id===batchId,measurements,
  'Missing, changed or invalid evidence. No report was created. Refresh the queue and check the affected takes.',signal)
 const rows=items.map(({record,sha256,matched})=>entry.parse({...record,evidenceSha256:sha256,integrity:matched?'matched':'first-check'}))
 rows.sort((a,b)=>batchId?a.batch!.item-b.batch!.item:a.created.localeCompare(b.created)||a.id.localeCompare(b.id))
 return report(rows,batchId,created)
}
export async function readQAReport(raw:string):Promise<QAReport>{
 if(new TextEncoder().encode(raw).byteLength>maxReportSize)throw Error('Report exceeds 16 MiB.')
 try{
  const input=JSON.parse(raw)
  const parsed=z.object({version:z.literal('kinetic.qa.v1'),policy:z.literal(policy.version),created:stamp,
   batchId:id.nullable(),rows:z.array(entry).min(1),sha256:hash}).parse(input)
  const rebuilt=await report(parsed.rows,parsed.batchId,parsed.created)
  if(JSON.stringify(input)!==JSON.stringify(rebuilt))throw Error()
  return rebuilt
 }catch{throw Error('Invalid QA report. Check its version, checksum and totals.')}
}
export async function deliveryReport(snapshot:QAReport,scope:'accepted'|'all'){
 const checked=await readQAReport(JSON.stringify(snapshot))
 if(scope==='all')return checked
 const permitted=new Set(checked.eligibleIds)
 if(!permitted.size)throw Error('No accepted camera or upload evidence in this selection.')
 return report(checked.rows.filter(row=>permitted.has(row.id)),checked.batchId,checked.created)
}
export function compareReports(prior:QAReport,current:QAReport){
 if(prior.batchId!==current.batchId)throw Error('Select the same batch or station scope as the saved report.')
 const before=new Map(prior.rows.map(r=>[r.id,r.evidenceSha256])),after=new Map(current.rows.map(r=>[r.id,r.evidenceSha256]))
 const added=current.rows.filter(r=>!before.has(r.id)).map(r=>r.id)
 const missing=prior.rows.filter(r=>!after.has(r.id)).map(r=>r.id)
 const changed=current.rows.filter(r=>before.has(r.id)&&before.get(r.id)!==r.evidenceSha256).map(r=>r.id)
 return {added,missing,changed,unchanged:current.rows.length-added.length-changed.length}
}
