import type {Dataset} from './desk.ts'
import {linkedHold} from './labelFlags.ts'
import {canUse} from './semantic.ts'
import {gripSteps} from './grips.ts'
import {cameraRoles} from './recordingLayout.ts'

export const stages=['ready','attention','finished'] as const
export type Stage=typeof stages[number]
export type State='ready'|'flagged'|'linked'|'integrity'|'withheld'|'kept'|'excluded'
export type WorkItem={
 n:number,id:number,rows:number,stage:Stage,state:State,recovery:boolean,
 waitingFor?:number,blocks?:{id:number,rows:number},paused:boolean
}
export const stageFilter=(name:string):name is Stage=>stages.some(s=>s===name)
export const isWorkFilter=(name:string)=>stageFilter(name)||name==='integrity'||name==='withheld'

// Every episode has exactly one current disposition. A saved confirmation can be
// paused while the earlier grip is in dispute. Leave that saved decision intact.
export function reviewWork(data:Dataset,semantic:boolean){
 const {checks,field}=data
 const byId=new Map<number,WorkItem>()
 const work=data.report.episodes.map((ep,n):WorkItem=>{
  const id=ep.episodeIndex,check=checks[id]
  const label=semantic?field?.annotations?.labels[n]:undefined
  const prior=semantic?linkedHold(data,n):undefined
  const state:State=check?.decision==='exclude'?'excluded':
   check?.decision==='flag'?'flagged':prior?'linked':ep.status==='hold'?'integrity':
   semantic&&!canUse(label)?'withheld':
   check?.decision==='keep'&&(!semantic||check.accepted===label?.proposed.instruction)?'kept':'ready'
  const stage=state==='ready'?'ready':state==='kept'||state==='excluded'?'finished':'attention'
  const row:WorkItem={n,id,rows:ep.frameCount,stage,state,recovery:label?.proposed.kind==='recovery',
   paused:!!prior&&!!check?.accepted,waitingFor:prior?.episode}
  byId.set(id,row)
  return row
 })
 for(const item of work){
  if(item.waitingFor===undefined)continue
  const source=byId.get(item.waitingFor)
  if(source)source.blocks={id:item.id,rows:item.rows}
 }
 // Review disputed sources before dependent returns. Then inspect hard data
 // checks and withheld proposals. Ready recoveries come before routine transfers.
 function order(item:WorkItem){
  switch(item.state){
   case 'flagged':return item.blocks?0:1
   case 'linked':return 2
   case 'integrity':return 3
   case 'withheld':return 4
   case 'ready':return item.recovery?5:6
   default:return 7
  }
 }
 return work.sort((a,b)=>order(a)-order(b)||a.n-b.n)
}

export function counts(work:WorkItem[]){
 const result={ready:0,attention:0,finished:0,flagged:0,linked:0,withheld:0,integrity:0,kept:0,excluded:0,paused:0,
  readyRows:0,linkedRows:0,keptRows:0}
 for(const item of work){
  result[item.stage]++
  if(item.state!=='ready')result[item.state]++
  if(item.paused)result.paused++
  if(item.state==='ready')result.readyRows+=item.rows
  if(item.state==='linked')result.linkedRows+=item.rows
  if(item.state==='kept')result.keptRows+=item.rows
 }
 return result
}

export function workQueue(data:Dataset,filter:string,semantic:boolean){
 return reviewWork(data,semantic).filter(item=>item.stage===filter||item.state===filter)
  .map(({n})=>({v:data.report.episodes[n],n}))
}

// The same calibrated return rule as the exported grip targets. For a two-object
// episode, the first grip may be a placement even when the second is a return.
export function labelPin(data:Dataset,n:number){
 const field=data.field,labels=field?.annotations?.labels,label=labels?.[n]
 if(!field||!labels||!label)return
 const flag=data.checks[label.episode]?.flag
 if(flag)return {frame:flag.frame,camera:flag.camera}
 if(!label.events.length)return
 const prior=label.window?labels.find(v=>v.episode===label.window!.first):undefined
 const returning=label.proposed.kind==='recovery'&&canUse(label)?
  gripSteps(field.pack.episodes[n].task,label,prior).find(s=>s.verb==='return'):undefined
 return {frame:returning?.frame??label.events[0].frame,camera:cameraRoles(field.pack).wrist}
}

// Pick the affected grip even if another grip would normally open first.
export function repeatPin(data:Dataset,n:number){
 const field=data.field,label=field?.annotations?.labels[n]
 if(!field||!label?.events.length)return
 const camera=cameraRoles(field.pack).wrist
 const clip=field.pack.episodes[n]
 const event=label.events.find(e=>clip.cameras[camera].repeats.includes(e.frame))
 return event?{camera,frame:event.frame}:undefined
}
