import {other,opposite,type Task} from './domain.ts'
import {blocks,evaluate,policy,type Box,type Sample} from './engine.ts'
import {continuity} from './continuity.ts'

type Point={at:number,reason:string}
export type TaskFitRow=Point&{task:Task,submitted:boolean,fit:boolean}
export type TaskFit={kind:'submitted'|'alternative'|'none'|'uncertain',rows:TaskFitRow[]}

function measured(b:Box|null):b is Box{
 return !!b&&[b.x,b.y,b.w,b.h].every(Number.isFinite)&&
  b.x>=0&&b.x<=1&&b.y>=0&&b.y<=1&&b.w>0&&b.w<=1&&b.h>0&&b.h<=1
}

// Both measurements refer to the same archived pictures. A gap in either
// trace, even after an early verdict, prevents a unique interpretation.
function evidenceIssue(recorded:Sample[],decoded:Sample[]):Point|null{
 let previous=-1
 if(!recorded.length||!decoded.length)return {at:0,reason:'Missing trace'}
 for(let i=0;i<Math.max(recorded.length,decoded.length);i++){
  const a=recorded[i],b=decoded[i]
  const t=a?.t??b?.t
  if(!Number.isSafeInteger(t)||t<=previous)return {at:Math.max(0,previous),reason:'Invalid frame time'}
  if(!a||!b)return {at:t,reason:'Missing frame'}
  if(a.t!==b.t)return {at:t,reason:'Frame times differ'}
  if(t-previous>policy.gap)return {at:t,reason:'Gap in recording'}
  previous=t
  for(const k of blocks){
   const box=a[k],seen=b[k]
   if(!measured(box)||!measured(seen))return {at:t,reason:'Block not visible'}
   // Same geometric tolerances as the pixel audit. Here even one conflicting
   // observation is enough to withhold an alternative task suggestion.
   const drift=Math.hypot((box.x-seen.x)/box.w,(box.y-seen.y)/box.h)
   const area=seen.w*seen.h/(box.w*box.h)
   if(drift>.2||area<.58||area>1.72||!Number.isFinite(area))return {at:t,reason:'Measurements differ'}
  }
 }
 return null
}

type Observation=Point&{outcome:'fit'|'block'|'bin'|'both'|'exit'|'movement'|'uncertain'}
function score(trace:Sample[],task:Task):Observation{
 const result=evaluate(trace,task,true)
 const {status,at,onset}=result
 if(status==='block')return {outcome:'block',at:onset,reason:'Other block moved'}
 if(status==='bin')return {outcome:'bin',at:onset,reason:'Settled in '+opposite(task.bin)}
 if(status!=='ready'){
  // With continuous measurements, the only timed review latch in evaluate
  // is sustained movement of both blocks. A cutoff alone proves nothing.
  if(status==='review'&&at-onset>=policy.move)return {outcome:'both',at:onset,reason:'Both blocks moved'}
  return {outcome:'uncertain',at,reason:'Placement unclear'}
 }
 const issue=continuity(trace,task,result)
 if(!issue)return {outcome:'fit',at,reason:'Stable placement'}
 if(issue.severity==='discrepancy'&&(issue.kind==='exit'||issue.kind==='movement')){
  return {outcome:issue.kind,at:issue.at,reason:issue.kind==='exit'?'Left the bin':'Moved after settling'}
 }
 // A brief recovery or scale warning still requires a human decision.
 return {outcome:'uncertain',at:issue.at,reason:'Check after placement'}
}

function compare(a:Observation,b:Observation):Observation{
 const earliest=Math.min(a.at,b.at)
 if(a.outcome!==b.outcome){
  // A late exit in just one replay is more informative than the earlier
  // placement in the other replay.
  const at=a.outcome==='fit'?b.at:b.outcome==='fit'?a.at:earliest
  return {outcome:'uncertain',at,reason:'Replays disagree'}
 }
 // Use the same 200 ms decision timing tolerance as the pixel audit.
 if(Math.abs(a.at-b.at)>200)return {outcome:'uncertain',at:earliest,reason:'Timing differs'}
 return {...a,at:a.outcome==='fit'?Math.max(a.at,b.at):earliest}
}

/** Advisory only. Reuse both traces for each task without changing the command or review. */
export function taskFit(samples:Sample[],decoded:Sample[],submitted:Task):TaskFit{
 const {object,bin}=submitted
 const tasks:Task[]=[{object,bin},{object,bin:opposite(bin)},
  {object:other(object),bin},{object:other(object),bin:opposite(bin)}]
 const issue=evidenceIssue(samples,decoded)
 const outcomes=tasks.map((task):Observation=>issue?{outcome:'uncertain',...issue}:
  compare(score(samples,task),score(decoded,task)))
 const count=outcomes.filter(o=>o.outcome==='fit').length
 const uncertain=count>1||outcomes.some(o=>o.outcome==='uncertain')
 const rows=tasks.map((task,i)=>{
  const {outcome,at,reason}=outcomes[i]
  const candidate=outcome==='fit'
  return {task,submitted:i===0,fit:candidate&&!uncertain,at,
   reason:candidate&&uncertain?'Match unclear':reason}
 })
 const kind=uncertain?'uncertain':!count?'none':rows[0].fit?'submitted':'alternative'
 return {kind,rows}
}
