import {blocks,displaced,finalFrame,policy,rescaled,type Result,type Sample} from './engine.ts'
import {other,type Task} from './domain.ts'
import type {Take} from './archive.ts'

export const placementWindowMs=750
export function checkingPlacement(result:Result,t:number){
 return result.status==='ready'&&t>=result.at&&t<Math.min(policy.timeout,result.at+placementWindowMs)
}

export type ContinuityIssue={
 severity:'inspect'|'discrepancy'
 kind:'gap'|'missing'|'scale'|'exit'|'movement'
 at:number
 through:number
 reason:string
}

// The live decision must remain reproducible from its prefix alone. A longer
// file can contain a second action. Check the available suffix separately and
// anchor it to the decision sample, never to a potentially bad last frame.
export function continuity(samples:Sample[],task:Task,result:Result):ContinuityIssue|null{
 if(result.status!=='ready'||!samples.length||samples.at(-1)!.t<=result.at)return null
 const index=samples.findIndex(f=>f.t===result.at)
 const base=samples[index]
 if(!base?.red||!base.green)throw Error('Missing placement reference.')
 const extra=other(task.object)
 function conflict(s:Sample):ContinuityIssue['kind']|null{
  if(!s.red||!s.green)return 'missing'
  if(blocks.some(k=>rescaled(s[k]!,base[k]!)))return 'scale'
  if(!finalFrame(s,task))return 'exit'
  if(displaced(s[extra]!,base[extra]!)||displaced(s[task.object]!,base[task.object]!))return 'movement'
  return null
 }
 const reasons={
  gap:'The sample clock has a gap',
  missing:'A block is no longer visible',
  scale:'A block changed apparent size',
  exit:'The '+task.object+' block left the '+task.bin+' landing area',
  movement:'A block moved from its settled position'
 }
 let warning:ContinuityIssue|null=null
 let start=-1,first:ContinuityIssue['kind']|null=null
 for(let i=index+1;i<samples.length;i++){
  const frame=samples[i],t=frame.t,dt=t-samples[i-1].t
  if(dt>policy.gap)return {kind:'gap',at:t,through:t,severity:'discrepancy',
   reason:reasons.gap+' of '+dt+' ms after placement. The rest of this transfer cannot be verified.'}
  const kind=conflict(frame)
  if(!kind){
   if(first==='missing'&&t-start>=policy.missing)return {kind:first,at:start,through:t,severity:'discrepancy',
    reason:'Visibility was interrupted for '+(t-start)+' ms after placement. Repeat with a clear view.'}
   if(first&&!warning)warning={kind:first,at:start,through:samples[i-1].t,severity:'inspect',
    reason:reasons[first]+' briefly after placement. Inspect the recovery before approval.'}
   start=-1;first=null;continue
  }
  if(!first){first=kind;start=t}
  // A switch between two abnormal states does not count as recovery.
  const last=i===samples.length-1
  const sustained=t-start>=(first==='missing'?policy.missing:policy.move)
  if(sustained||last)return {kind:first,at:start,through:t,severity:'discrepancy',
   reason:reasons[first]+' after placement. '+(sustained?'The placement remained unverified for at least '+(t-start)+' ms.':'The last frame does not confirm a stable transfer.')}
 }
 return warning
}

export function requireContinuity(t:Take){
 if(t.review!=='accepted')return
 const issue=continuity(t.samples,t.command.task,t.result)
 if(issue&&(issue.severity==='discrepancy'||!t.note.trim()||t.audit?.level!=='inspect'))
  throw Error('Review the frames after placement before approving this take.')
}
