import type {Dataset} from './desk.ts'
import type {Field} from './field.ts'
import {canUse} from './semantic.ts'

// A flag is a local request to recheck a proposal. It never modifies model output.
export const flagReasons={
 object:'Wrong object or color',order:'Wrong action order',action:'Missing or extra action',
 recovery:'Recovery is unclear',destination:'Wrong destination',evidence:'Insufficient camera evidence',
 wording:'Instruction needs revision',other:'Other'
}
export type FlagReason=keyof typeof flagReasons
export type FlagInput={reason:FlagReason,frame:number,camera:number,suggestion:string,comment:string}
export type LabelFlag=FlagInput&{
 episode:number,run:string,proposalId:string,proposalText:string,view:string,sha256:string,sourceFrame:number
}

// A pin locates the reviewer's evidence. The reason concerns the whole proposal.
// Challenge the linked return only for disputes about the observed picks themselves.
export const challengesGrip=(reason:FlagReason)=>reason==='object'||reason==='action'||reason==='evidence'
export type RecoveryLink={episode:number,prior:number,confirmed:boolean}
export function recoveryLink(data:Dataset,index:number):RecoveryLink|undefined{
 const label=data.field?.annotations?.labels[index]
 if(!label?.window||label.window.first===label.episode||label.proposed.kind!=='recovery'||!canUse(label))return
 const own=data.checks[label.episode]
 if(own?.decision==='flag'||own?.decision==='exclude'||data.report.episodes[index].status==='hold')return
 return {episode:label.episode,prior:label.window.first,confirmed:!!own?.accepted}
}

export function priorChallenge(data:Dataset,index:number){
 const label=data.field?.annotations?.labels[index]
 if(!label?.window||label.window.first===label.episode||label.proposed.kind!=='recovery')return
 const flag=data.checks[label.window.first]?.flag
 return flag&&challengesGrip(flag.reason)?flag:undefined
}
export function linkedHold(data:Dataset,index:number){
 const flag=priorChallenge(data,index)
 return flag&&recoveryLink(data,index)?flag:undefined
}

const normalize=(s:string)=>s.trim().replace(/\s+/gu,' ').toLowerCase()
export function makeFlag(field:Field,index:number,input:FlagInput):LabelFlag{
 const clip=field.pack.episodes[index],batch=field.annotations,label=batch?.labels[index]
 if(!clip||!batch||!label||label.episode!==clip.id)throw Error('Open the matching labelled recording.')
 const {camera,frame,reason}=input
 if(!Number.isSafeInteger(camera)||!clip.cameras[camera]||!Number.isSafeInteger(frame)||frame<0||frame>=clip.frames)
  throw Error('Select a recorded camera frame.')
 if(typeof reason!=='string'||!Object.hasOwn(flagReasons,reason))throw Error('Select a reason.')
 if(typeof input.suggestion!=='string'||input.suggestion.length>410||typeof input.comment!=='string'||input.comment.length>600)
  throw Error('Check the length of the review text.')
 const comment=input.comment.trim(),suggestion=input.suggestion.trim()
 if(reason==='other'&&!comment)throw Error('Describe the issue in the comment.')
 if(suggestion&&normalize(suggestion)===normalize(label.proposed.instruction))
  throw Error('Change the suggestion or leave it blank.')
 const cam=clip.cameras[camera]
 return {reason,frame,camera,suggestion,comment,episode:clip.id,run:batch.run,proposalId:label.proposed.id,
  proposalText:label.proposed.instruction,view:field.pack.cameras[camera],sha256:cam.sha256,sourceFrame:cam.first+frame}
}

// Restore only when the exact frame, camera, model run and original proposal still match.
export function checkedFlag(field:Field,index:number,raw:unknown){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Missing flag evidence.')
 const flag=makeFlag(field,index,raw as FlagInput)
 if(Object.keys(flag).length!==Object.keys(raw).length||
    Object.entries(flag).some(([k,v])=>!Object.hasOwn(raw,k)||(raw as Record<string,unknown>)[k]!==v))
  throw Error('Mismatched flag evidence.')
 return flag
}

const version='kinetic.label-flag.v1'
function record(data:Dataset,i:number,flag:LabelFlag){
 const field=data.field!,ep=field.pack.episodes[i]
 const {repo,revision,license}=field.pack
 return {version,status:'needs_review',episode_index:ep.id,
  source:{repo,revision,license,recording:ep.source,part:ep.part,task:ep.task},
  evidence:{...flag,reasonText:flagReasons[flag.reason],file:ep.cameras[flag.camera].original,
   timestamp:data.report.episodes[i].samples[flag.frame].time},
  annotation:field.annotations!.labels[i]}
}

export function exportFlags(data:Dataset){
 const field=data.field
 if(!field?.annotations)throw Error('No labelled recording open.')
 const rows=field.pack.episodes.flatMap((ep,i)=>{
  const check=data.checks[ep.id]
  if(check?.decision!=='flag')return []
  const flag=checkedFlag(field,i,check.flag)
  return [JSON.stringify(record(data,i,flag))]
 })
 if(!rows.length)throw Error('No flags to export.')
 return rows.join('\n')+'\n'
}

export function isFlagFile(text:string){
 const first=text.trimStart().split('\n',1)[0]
 try{return JSON.parse(first)?.version===version}catch{return false}
}
function equal(expected:unknown,raw:unknown):boolean{
 if(expected===raw)return true
 if(!expected||!raw||typeof expected!=='object'||typeof raw!=='object'||Array.isArray(expected)!==Array.isArray(raw))return false
 return Object.keys(expected).length===Object.keys(raw).length&&Object.entries(expected)
  .every(([key,value])=>Object.hasOwn(raw,key)&&equal(value,(raw as Record<string,unknown>)[key]))
}

// Build an atomic preview. Reject mixed files and rebuild all immutable evidence
// from the active recording rather than taking the imported values on trust.
export function previewFlags(data:Dataset,text:string){
 const field=data.field
 if(!field?.annotations)throw Error('Open the labelled dataset before importing flags.')
 const rows=text.split(/\r?\n/).filter(x=>x.trim())
 const positions=new Map(field.pack.episodes.map((ep,i)=>[ep.id,i]))
 if(!rows.length||rows.length>positions.size)throw Error('Expected at most one flag per recorded episode.')
 const seen=new Set<number>(),checks={...data.checks}
 const changes=rows.map((line,n)=>{
  try{
   const row=JSON.parse(line),id=row.episode_index
   const pos=positions.get(id)
   if(pos===undefined||seen.has(id))throw Error()
   seen.add(id)
   const flag=makeFlag(field,pos,row.evidence)
   const expected=JSON.parse(JSON.stringify(record(data,pos,flag)))
   if(!equal(expected,row))throw Error()
   const prior=checks[id]
   checks[id]={decision:'flag',flag,note:prior?.note}
   return {pos,flag,prior:prior?.accepted?'Confirmed':prior?.flag?'Flagged':prior?.decision==='keep'?'Kept':prior?.decision==='exclude'?'Excluded':'Pending'}
  }catch{throw Error('Flag '+(n+1)+' is duplicated or does not match the current recording, task and run. No flags were imported.')}
 })
 const affected=changes.filter(row=>row.prior!=='Pending').length
 const next={...data,checks,episode:changes[0].pos}
 const paused:RecoveryLink[]=[],released:RecoveryLink[]=[]
 for(const [i] of field.annotations.labels.entries()){
  const link=recoveryLink(next,i)
  if(!link)continue
  const before=priorChallenge(data,i),after=priorChallenge(next,i)
  if(!before&&after)paused.push(link)
  if(before&&!after)released.push(link)
 }
 return {changes,affected,next,paused,released}
}
