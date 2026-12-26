import type { Take } from './archive.ts'
import {continuity} from './continuity.ts'
import { policy, type Sample } from './engine.ts'

export type Scope='recorded'|'simulated'
export const scopeOf=(t:Take):Scope=>t.origin==='camera'||t.origin==='video'?'recorded':'simulated'
export const taskKey=(t:Take)=>t.command.task.object+' → '+t.command.task.bin

// Each reason has a single primary bucket. A missing detection can accompany
// other failures, so the visibility denominator is computed independently.
export const causes={
  changed:['Placement changed','Inspect the remaining frames after the first stable placement. Repeat with one action and a clear view through the end.'],
  alignment:['Mat alignment changed','Check the first frame against the largest shift. Secure the mat and camera, recalibrate and repeat.'],
  block:['Wrong block','Replay the first movement. Confirm the requested color and place the other block further from the operator’s path.'],
  bin:['Wrong destination','Check the bin labels against the task, then verify camera alignment with both landing zones.'],
  both:['Both blocks moved','Separate the starting positions and keep the unused hand outside the work area.'],
  loss:['Visibility lost','Check hand coverage, shadows and color contrast at the first missed detection. Repeat with a clear view.'],
  timing:['Frame timing','Check capture load and frame cadence. A clock gap leaves motion unobserved.'],
  start:['Start not confirmed','Return both blocks to their guides and hold them still before moving.'],
  scale:['Scale changed','Check the camera mount, object height and partial occlusion. Recalibrate if the camera moved.'],
  incomplete:['Incomplete transfer','Keep recording until the target rests inside the destination for half a second.'],
  audit:['Evidence mismatch','Compare decoded and recorded outlines in the visual audit. Collect a fresh take if the mismatch persists.'],
  excluded:['Excluded by reviewer','Read the reviewer note and inspect the take before another attempt.'],
  review:['Unresolved evidence','Open the recorded verdict and compare it against the original frames.']
} as const
export type Cause=keyof typeof causes
export function primaryCause(t:Take):Cause|null{
  const {status,reason}=t.result
  if(t.audit?.registration?.state==='shift')return 'alignment'
  if(continuity(t.samples,t.command.task,t.result)?.severity==='discrepancy')return 'changed'
  if(t.audit?.level==='discrepancy')return 'audit'
  if(status==='block'||status==='bin')return status
  if(status==='ready')return t.review==='excluded'?'excluded':null
  if(/clock gap/i.test(reason))return 'timing'
  if(/disappeared|visibility/i.test(reason))return 'loss'
  if(/both blocks moved/i.test(reason))return 'both'
  if(/start positions/i.test(reason))return 'start'
  if(/scale changed/i.test(reason))return 'scale'
  if(/did not finish|ended before/i.test(reason))return 'incomplete'
  return 'review'
}

export type LossWindow={from:number,to:number,missing:number}
export function visibility(samples:Sample[],until:number){
  const windows:LossWindow[]=[]
  let current:LossWindow|undefined
  let visibleMs=0,lostMs=0,unknownMs=0,previous:Sample|undefined
  for(const s of samples){
    if(s.t>until)break
    if(previous){
      const dt=s.t-previous.t
      if(dt>policy.gap){unknownMs+=dt;current=undefined}
      else if(current){
        current.to=s.t
        lostMs+=dt
      }else visibleMs+=dt
    }
    if(!s.red||!s.green){
      if(!current){current={from:s.t,to:s.t,missing:0};windows.push(current)}
      current.missing++
    }else current=undefined
    previous=s
  }
  return {windows,lostMs,visibleMs,unknownMs}
}
type Observation={take:Take,cause:Cause|null,loss:ReturnType<typeof visibility>}
export type Episode={
  first:Observation
  attempts:Observation[]
  recoveredBy?:Take
  repeated:Cause[]
}
export type CauseGroup={
  cause:Cause
  rows:Observation[]
  repeated:number
}

export function insights(takes:Take[],scope:Scope='recorded',task=''){
  const source=takes.filter(t=>scopeOf(t)===scope)
  const tasks=[...new Set(source.map(taskKey))].sort()
  const unique=new Map<string,Observation>()
  for(const t of source){
    if((task&&taskKey(t)!==task)||unique.has(t.id))continue
    unique.set(t.id,{take:t,cause:primaryCause(t),loss:visibility(t.samples,t.result.at)})
  }
  const rows=Array.from(unique.values()).sort((a,b)=>b.take.created.localeCompare(a.take.created))
  const children=new Map<string,Observation[]>()
  const roots:Observation[]=[]
  for(const row of rows){
    const t=row.take
    if(!t.parent){roots.push(row);continue}
    const parent=unique.get(t.parent)
    if(!parent||taskKey(parent.take)!==taskKey(t))continue
    const list=children.get(t.parent)??[]
    list.push(row)
    children.set(t.parent,list)
  }
  // Walk only known original takes. A cycle, a missing parent or a task/scope
  // switch has no trustworthy lineage, but still contributes per-take metrics.
  let linked=0
  const episodes:Episode[]=[]
  const family=new Map<string,Episode>()
  for(const first of roots){
    const attempts:Observation[]=[first]
    const counts=new Map<Cause,number>()
    for(let i=0;i<attempts.length;i++){
      const {take,cause}=attempts[i]
      if(cause)counts.set(cause,(counts.get(cause)??0)+1)
      const next=children.get(take.id)
      if(next)attempts.push(...next)
    }
    linked+=attempts.length-1
    if(!first.cause||attempts.length===1)continue
    const recoveredBy=attempts.slice(1)
      .filter(x=>x.take.review==='accepted'&&x.take.result.status==='ready'&&!x.cause)
      .sort((a,b)=>a.take.created.localeCompare(b.take.created))[0]?.take
    const repeated=Array.from(counts.keys()).filter(c=>counts.get(c)!>=2)
    const episode={first,attempts,recoveredBy,repeated}
    episodes.push(episode)
    for(const attempt of attempts)family.set(attempt.take.id,episode)
  }
  const groups=new Map<Cause,CauseGroup>()
  let pending=0,accepted=0,flagged=0,lossTakes=0,windowCount=0,lostMs=0,unknownMs=0,observedMs=0
  for(const {take,loss,cause} of rows){
    if(take.review==='pending')pending++
    if(take.review==='accepted')accepted++
    lostMs+=loss.lostMs
    unknownMs+=loss.unknownMs
    observedMs+=loss.lostMs+loss.visibleMs
    if(loss.windows.length){lossTakes++;windowCount+=loss.windows.length}
    if(!cause)continue
    flagged++
    const group=groups.get(cause)??{cause,rows:[],repeated:0}
    group.rows.push(unique.get(take.id)!)
    groups.set(cause,group)
  }
  for(const episode of episodes)for(const cause of episode.repeated)groups.get(cause)!.repeated++
  return {
    scope,tasks,rows,episodes,family,
    groups:Array.from(groups.values()).sort((a,b)=>b.rows.length-a.rows.length||a.cause.localeCompare(b.cause)),
    total:rows.length,pending,accepted,flagged,lossTakes,windowCount,lostMs,unknownMs,observedMs,
    unlinked:rows.length-roots.length-linked,
    recovered:episodes.filter(e=>e.recoveredBy).length,
    repeated:episodes.filter(e=>e.repeated.length>0).length
  }
}
