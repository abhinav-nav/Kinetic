import {makeTake,type Capture,type Take} from './archive.ts'
import {auditSummary,type AuditReport} from './forensics.ts'
import {policy} from './engine.ts'
import {continuity} from './continuity.ts'
import {instructionConflict} from './instruction.ts'
import type {Command} from './domain.ts'

export const maxClips=24,maxFileSize=64*1024*1024
export type FileEvidence=Required<Pick<Capture,'frames'|'clock'|'samples'>>&{durationMs:number}
export type BatchRow={
 item:number,state:'hold'|'inspect'|'review'|'duplicate'|'error'|'stopped',message:string,
 origin?:'video'|'test',sha256?:string,takeId?:string,matchedItem?:number,
 durationMs?:number,samples?:number,result?:Take['result'],audit?:Take['audit']
}
export type BatchProgress={item:number,stage:'Checking file'|'Reading motion'|'Verifying JPEGs'|'Saving',fraction:number}
type IO={
 read:(file:File,signal:AbortSignal,progress:(n:number)=>void)=>Promise<FileEvidence>,
 example:(file:File)=>Promise<boolean>,
 audit:(take:Take,signal:AbortSignal,progress:(n:number)=>void)=>Promise<AuditReport>,
 save:(take:Take)=>Promise<void>,
 progress?:(p:BatchProgress)=>void,complete?:(row:BatchRow)=>void
}
export class ClipIssue extends Error{}
export function confirmed(cmd?:Command):cmd is Capture['command']{
 return !!cmd?.task&&!instructionConflict(cmd)
}
export function triage(t:Take):'hold'|'inspect'|'review'{
 if(instructionConflict(t.command)||t.result.status!=='ready'||t.audit?.level==='discrepancy')return 'hold'
 const issue=continuity(t.samples,t.command.task,t.result)
 if(issue?.severity==='discrepancy')return 'hold'
 return issue||t.audit?.level==='inspect'?'inspect':'review'
}
export function nextBatchTake<T extends Pick<Take,'id'|'review'|'batch'>>(rows:T[],current?:Pick<Take,'id'|'batch'>){
 const batch=current?.batch
 if(!batch)return
 const remaining=rows.filter(row=>row.id!==current.id&&row.review==='pending'&&row.batch?.id===batch.id)
  .sort((a,b)=>a.batch!.item-b.batch!.item)
 return remaining.find(row=>row.batch!.item>batch.item)??remaining[0]
}
export function checkCoverage(e:FileEvidence){
 if(!Number.isInteger(e.durationMs)||e.durationMs<1||e.durationMs>policy.timeout)throw new ClipIssue('Use a video up to 12 seconds with a known duration.')
 if(!e.samples.length||e.samples.length!==e.frames.length)throw new ClipIssue('No complete frame sequence.')
 const last=e.samples.at(-1)!.t
 if(e.samples[0].t>policy.gap||last>e.durationMs||e.durationMs-last>policy.gap)throw new ClipIssue('Start or end missing. Retry with a steady local video.')
 if(e.frames.reduce((n,f)=>n+f.length,0)>24*1024*1024)throw new ClipIssue('Too much frame data. Trim the clip.')
}
async function fingerprint(file:File){
 const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
 return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
}
function summarize(rows:BatchRow[]){
 const counts=(origin:'video'|'test')=>{
  const items=rows.filter(r=>r.origin===origin&&r.takeId)
  const count=(state:BatchRow['state'])=>items.filter(r=>r.state===state).length
  return {saved:items.length,hold:count('hold'),inspect:count('inspect'),review:count('review')}
 }
 return {uploads:counts('video'),simulations:counts('test'),duplicates:rows.filter(r=>r.state==='duplicate').length,
  errors:rows.filter(r=>r.state==='error').length,stopped:rows.filter(r=>r.state==='stopped').length}
}
export type BatchReport=Awaited<ReturnType<typeof runBatch>>
export async function runBatch(files:File[],command:Command,simulation:boolean,signal:AbortSignal,io:IO){
 if(!confirmed(command))throw Error('Confirm one supported transfer first.')
 if(!files.length||files.length>maxClips)throw Error('Choose 1 to 24 videos.')
 const id=crypto.randomUUID(),started=new Date().toISOString()
 const seen=new Map<string,number>(),rows:BatchRow[]=[]
 const push=(row:BatchRow)=>{rows.push(row);io.complete?.(row)}
 // Decode, remeasure and commit one clip before opening the next. No filename,
 // transcript, raw speech or pixels are included in the operator report.
 for(const [i,file] of files.entries()){
  const item=i+1
  const stopped=()=>push({item,state:'stopped',message:'Stopped before saving.'})
  if(signal.aborted){stopped();continue}
  const stage=(stage:BatchProgress['stage'],fraction=0)=>io.progress?.({item,stage,fraction})
  let failure='Cannot verify the file or bundled examples.',sha256:string|undefined,origin:BatchRow['origin']
  try{
   stage('Checking file')
   if(!file.size||file.size>maxFileSize)throw new ClipIssue('Choose a nonempty file up to 64 MiB.')
   sha256=await fingerprint(file)
   signal.throwIfAborted()
   const matchedItem=seen.get(sha256)
   if(matchedItem){
    push({item,sha256,matchedItem,state:'duplicate',message:'Same bytes as clip '+matchedItem+'.'})
    continue
   }
   origin=simulation||await io.example(file)?'test':'video'
   signal.throwIfAborted()
   stage('Reading motion')
   failure='Could not read video. Try a supported MP4 or WebM.'
   const evidence=await io.read(file,signal,n=>stage('Reading motion',n))
   signal.throwIfAborted()
   checkCoverage(evidence)
   const {durationMs,clock,frames,samples}=evidence
   const take=makeTake({command,origin,clock,frames,samples,batch:{id,item,total:files.length,sha256,durationMs}})
   stage('Verifying JPEGs')
   failure='Could not verify the stored frames. Retry this file.'
   const report=await io.audit(take,signal,n=>stage('Verifying JPEGs',n))
   if(report.id!==take.id||report.frames.length!==samples.length)throw Error('Mismatched audit')
   take.audit=auditSummary(report)
   const state=triage(take)
   const message=report.level==='discrepancy'||take.result.status==='ready'&&report.level==='inspect'
    ?report.findings[0]?.reason??'Inspect visual evidence.':take.result.reason
   signal.throwIfAborted()
   stage('Saving')
   failure='Local save failed. Check browser storage before retrying.'
   // A stop during a transaction waits for its true outcome.
   await io.save(take)
   seen.set(sha256,item)
   push({item,origin,state,message,sha256,durationMs,samples:samples.length,takeId:take.id,result:take.result,audit:take.audit})
  }catch(error){
   if(signal.aborted){stopped();continue}
   push({item,origin,sha256,state:'error',message:error instanceof ClipIssue?error.message:failure})
  }
 }
 return {version:'kinetic.batch.v1',id,started,finished:new Date().toISOString(),task:command.task,
  commandSource:command.source,languageCheck:command.check?.choice??null,
  selectionCount:files.length,review:'All saved takes require human review.',summary:summarize(rows),rows}
}
