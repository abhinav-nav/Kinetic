import {digest} from './fileDigest.ts'
import {isWorkFilter,repeatPin,workQueue} from './reviewQueue.ts'
import {auditTrajectory,trajectoryDemo,type TrajectoryEpisode as Episode,type TrajectoryIssue as Issue,type TrajectoryReport as Report} from './trajectoryAudit.ts'

import {checkedFlag,linkedHold,priorChallenge,type LabelFlag} from './labelFlags.ts'
export type Decision='keep'|'exclude'|'flag'
import {canUse,omittedTargets,returnConflict} from './semantic.ts'
export type Review={decision?:Decision,note?:string,accepted?:string,flag?:LabelFlag}
import type {Field,FieldResult} from './field.ts'
export function fromField(d:FieldResult,episodeId=0):Dataset{
 return {...d,checks:{},name:d.field.pack.name,episode:Math.max(0,d.report.episodes.findIndex(e=>e.episodeIndex===episodeId))}
}
export type Dataset={pendingLabels?:{from?:string,needsFile:boolean},project?:import('./projects.ts').ProjectHandle,field?:Field,logSha256?:string,tabSave?:'on'|'unavailable',report:Report,file?:File,name:string,checks:Record<number,Review>,episode:number}
export function dataset(text=trajectoryDemo(),file?:File):Dataset{
 const report=auditTrajectory(text)
 const episode=report.episodes.findIndex(e=>e.status==='hold')
 const first=report.episodes.findIndex(e=>e.status==='inspect')
 return {name:file?.name??'Robot arm · Reach',file,report,checks:{},episode:episode>=0?episode:Math.max(0,first)}
}
// Link a review to the actual log bytes, even after the file is renamed.
export async function localLog(file:File,bytes?:ArrayBuffer):Promise<Dataset>{
 const content=bytes??await file.arrayBuffer()
 const data=dataset(new TextDecoder('utf-8',{fatal:true}).decode(content),file)
 if(!globalThis.crypto?.subtle)throw Error('Open Kinetic over HTTPS to verify your recording.')
 return {...data,logSha256:await digest(content)}
}
export function reviewFile(data:Dataset){
 const {report,checks}=data
 return {
  version:'kinetic.decisions.v1',logSha256:data.logSha256,fieldSha256:data.field?.manifestHash,semanticRun:data.field?.annotations?.run,synthetic:report.synthetic,source:data.field?{repo:data.field.pack.repo,revision:data.field.pack.revision,license:data.field.pack.license}:data.file?'local':'reach-example',
  frameCount:report.frameCount,episodeCount:report.episodeCount,
  episodes:report.episodes.map(e=>{
   const review=checks[e.episodeIndex]
   return {episode:e.episodeIndex,frames:e.frameCount,firstFrame:e.firstFrame,lastFrame:e.lastFrame,status:e.status,
    accepted:review?.accepted,flag:review?.flag,decision:review?.decision??'pending',note:review?.note?.trim()||undefined,issues:e.issues}
  })
 }
}
export function reviewed(check:Review|undefined,semantic:boolean){
 return !!check?.decision&&(!semantic||check.decision==='exclude'||check.decision==='flag'||!!check.accepted)
}
export function queue(data:Dataset,filter:string,semantic:boolean){
 if(isWorkFilter(filter))return workQueue(data,filter,semantic)
 const {field,checks,report}=data
 return report.episodes.map((v,n)=>({v,n})).filter(({v,n})=>{
  const label=field?.annotations?.labels[n],clip=field?.pack.episodes[n]
  switch(filter){
   case 'all':return true
   case 'repeats':return semantic&&!!repeatPin(data,n)
   case 'recovery':return semantic&&label?.proposed.kind==='recovery'
   case 'returns':return semantic&&returnConflict(label)
   case 'linked':return semantic&&!!linkedHold(data,n)
   case 'unresolved':return semantic&&!canUse(label)
   case 'flagged':return checks[v.episodeIndex]?.decision==='flag'
   case 'eligible':return semantic&&canUse(label)&&!priorChallenge(data,n)&&v.status!=='hold'&&checks[v.episodeIndex]?.decision!=='flag'
   case 'subset':return semantic&&!!clip&&!!omittedTargets(clip.task,label).length
   case 'paired':return clip?.part==='pre'||clip?.part==='post'
   case 'wrap':return v.issues.some(x=>x.kind==='rotation_wrap')
   case 'idle':return v.issues.some(x=>x.kind==='idle_edge')
   case 'pending':return !reviewed(checks[v.episodeIndex],semantic)
   default:return v.status===filter
  }
 })
}
export function decide(data:Dataset,decision:Decision|undefined,accept=false,filter='all',semantic=accept,flag?:LabelFlag):Dataset{
 const id=data.report.episodes[data.episode].episodeIndex
 if(decision==='keep'&&data.report.episodes[data.episode].status==='hold')throw Error('Resolve the data integrity issue before keeping this episode.')
 const label=data.field?.annotations?.labels[data.episode]
 if(accept&&(decision!=='keep'||!canUse(label)))throw Error('Only a supported instruction can be confirmed.')
 if(accept&&priorChallenge(data,data.episode))throw Error('Resolve the flag on the earlier grip before confirming this recovery.')
 const prior=data.checks[id]
 if(prior?.flag&&decision&&decision!=='flag')throw Error('Reopen the flagged label before making a decision.')
 if((decision==='flag')!==!!flag||flag&&(!semantic||!data.field))throw Error('Flag decisions require matching label evidence.')
 const review:Review={...prior,decision,accepted:accept?label!.proposed.instruction:undefined}
 if(flag)review.flag=checkedFlag(data.field!,data.episode,flag)
 else delete review.flag
 const checks={...data.checks,[id]:review}
 const visible=queue({...data,checks},filter,semantic)
 if(isWorkFilter(filter)){
  // Preserve the visible order, including return-first ordering, when a decision
  // removes the current episode or releases another episode from a linked hold.
  const before=queue(data,filter,semantic),at=before.findIndex(x=>x.n===data.episode)
  const ids=new Set(visible.map(x=>x.n))
  const next=before.slice(at+1).concat(before.slice(0,at)).find(x=>ids.has(x.n))
  return {...data,checks,episode:!decision||ids.has(data.episode)?data.episode:next?.n??visible[0]?.n??data.episode}
 }
 const pending=visible.filter(({v})=>!reviewed(checks[v.episodeIndex],semantic))
 const after=(list:typeof visible)=>(list.find(x=>x.n>data.episode)??list[0])?.n
 const stay=visible.some(x=>x.n===data.episode)
 const next=decision&&decision!=='flag'?after(pending):undefined
 return {...data,checks,episode:next??(stay?data.episode:after(visible)??data.episode)}
}
export const names:Record<Issue['kind'],string>={
 rotation_step:'Orientation step',rotation_wrap:'Rotation wrap',idle_edge:'Stationary edge',missing_frames:'Missing frames',timing_gap:'Timing gap',time_order:'Clock order',frame_order:'Frame order',
 action_jump:'Action spike',state_jump:'State spike',width_change:'Vector width',invalid_vector:'Invalid vector',stuck_action:'Repeated action'
}
export function issueRow(e:Episode,issue?:Issue){
 if(!issue)return 0
 const gap=issue.kind==='missing_frames'
 const i=e.samples.findIndex(s=>s.frame===(gap?issue.endFrame+1:issue.startFrame)&&s.time===(gap?issue.endSec:issue.startSec))
 return Math.max(0,i)
}
// Scrub in acquisition order. Preserve missing frame slots when frame numbers are monotonic.
export function scale(e:Episode){
 const indexed=e.samples.every((r,i,a)=>!i||r.frame>a[i-1].frame)
 const pos=e.samples.map((s,i)=>indexed?s.frame-e.firstFrame:i)
 const width=pos.at(-1)||1
 const fraction=(i:number)=>pos[i]/width
 function nearest(f:number){
  let a=0,b=pos.length-1
  const x=f*width
  while(a<b){const mid=(a+b)>>1;if(pos[mid]<x)a=mid+1;else b=mid}
  return a&&x-pos[a-1]<pos[a]-x?a-1:a
 }
 return {fraction,nearest,indexed}
}
export function connected(e:Episode,i:number){
 const a=e.samples[i-1],b=e.samples[i]
 if(!a||b.frame!==a.frame+1||b.time<=a.time||a.taskIndex!==b.taskIndex)return false
 return !e.fps||(e.cadence==='median'&&e.frameCount<4)||(b.time-a.time)*e.fps<=1.6
}
export function command(e:Episode,row:number,axis:number){
 const index=e.actionByState?e.actionByState[axis]:axis
 return index==null?null:e.samples[row].action[index]??null
}
export function series(e:Episode,axis:number){
 const {fraction}=scale(e)
 const values=e.samples.map((s,i)=>[command(e,i,axis),s.state?.[axis]??null])
 let min=Infinity,max=-Infinity
 for(const pair of values)for(const v of pair)if(v!==null){min=Math.min(min,v);max=Math.max(max,v)}
 if(min===Infinity){min=0;max=1}
 const range=Math.max(Math.abs(min),Math.abs(max))||1
 const span=max/range-min/range
 const y=(v:number)=>span===0?50:91-82*(v/range-min/range)/span
 function path(channel:0|1){
  let d=''
  for(let i=0;i<values.length;i++){
   const v=values[i][channel]
   if(v===null)continue
   const join=i&&values[i-1][channel]!==null&&connected(e,i)
   d+=(join?'L':'M')+(1000*fraction(i)).toFixed(2)+' '+y(v).toFixed(2)+(join?'':'h0.001')
  }
  return d
 }
 return {values,min,max,y,a:path(0),s:path(1)}
}
// Fixed dimensions of the illustrative, three-axis reach rig. The demo uses
// joint offsets in radians. No geometry is inferred for an uploaded robot.
export const rig={base:.78,upper:1.4,fore:1.33,tool:.64}
export function pose(v:(number|null)[]|null){
 if(!v||v.length<3||v.slice(0,3).some(x=>x===null||!Number.isFinite(x)||Math.abs(x)>2*Math.PI))return null
 const yaw=.36-v[0]!,shoulder=1.14+v[1]!,elbow=-1.58+v[2]!
 const radius=rig.upper*Math.cos(shoulder)+rig.fore*Math.cos(shoulder+elbow)
 const tip=[Math.cos(yaw)*radius,rig.base+rig.upper*Math.sin(shoulder)+rig.fore*Math.sin(shoulder+elbow)-rig.tool,-Math.sin(yaw)*radius] as const
 return {yaw,shoulder,elbow,tip}
}

export class PreparedReviewError extends Error{}
export function restoreReview(data:Dataset,body:string):Dataset{
 const wrong=()=>{throw Error('Choose a Kinetic review exported from this exact dataset revision.')}
 const p=data.field?.pack
 let json
 try{json=JSON.parse(body)}catch{return wrong()}
 if(json?.version!=='kinetic.decisions.v1'||json.synthetic!==data.report.synthetic||
    json.frameCount!==data.report.frameCount||!Array.isArray(json.episodes)||json.episodes.length!==data.report.episodes.length)return wrong()
 // One publisher revision can yield different camera subsets and telemetry exports.
 // Prepared folders must match the exact manifest whose clip digests were checked.
 if(data.field?.files&&(!data.field.manifestHash||json.fieldSha256!==data.field.manifestHash))
  throw new PreparedReviewError(json.fieldSha256===undefined?
   'This review has no prepared folder checksum. Re-export it from the saved project or review the recordings again.':
   'The review belongs to a different prepared folder. Use its original field manifest and camera files.')
 if(json.fieldSha256!==data.field?.manifestHash)return wrong()
 if(p){
  if(json.source?.repo!==p.repo||json.source?.revision!==p.revision||json.synthetic!==false)return wrong()
  if(json.semanticRun!==undefined&&json.semanticRun!==data.field?.annotations?.run)return wrong()
 }else if(!data.file||!data.logSha256||json.source!=='local'||json.logSha256!==data.logSha256||json.semanticRun!==undefined)return wrong()
 const checks:Dataset['checks']={}
 for(const [i,e] of data.report.episodes.entries()){
  const r=json.episodes[i]
  if(!r||r.episode!==e.episodeIndex||r.frames!==e.frameCount||r.firstFrame!==e.firstFrame||r.lastFrame!==e.lastFrame||
    !['keep','exclude','pending','flag'].includes(r.decision)||(r.decision==='keep'&&e.status==='hold')||
    (r.note!==undefined&&(typeof r.note!=='string'||r.note.length>600)))return wrong()
  const batch=data.field?.annotations
  if(r.accepted!==undefined&&(!batch||json.semanticRun!==batch.run||!canUse(batch.labels[i])||r.decision!=='keep'||r.accepted!==batch.labels[i].proposed.instruction))return wrong()
  if((r.decision==='flag')!==(r.flag!==undefined))return wrong()
  const review:Review={...(r.accepted?{accepted:r.accepted}:{}),decision:r.decision==='pending'?undefined:r.decision,note:r.note}
  if(r.decision==='flag'){
   if(!batch||json.semanticRun!==batch.run)return wrong()
   try{review.flag=checkedFlag(data.field!,i,r.flag)}catch{return wrong()}
  }
  checks[e.episodeIndex]=review
 }
 // Recompute all findings from the active data. Only reviewer input can be restored.
 return {...data,checks,episode:Math.max(0,data.report.episodes.findIndex(e=>!checks[e.episodeIndex].decision))}
}
