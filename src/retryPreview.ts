import {other} from './domain.ts'
import {excursionFrame} from './playback.ts'
import type {Responses} from './workspaceApi.ts'

// Both sides of a comparison use the same event selector. Each result maps
// back to an actual JPEG in its own capture, independently of the other take.
export function retryPreview({take,report}:Pick<Responses['open'],'take'|'report'>):Responses['retryFrame']|null{
 const {replay,continuity}=report
 const observed=report.frames.map(frame=>frame.sample)
 const decoded=continuity?.decoded,recorded=continuity?.recorded
 const issue=decoded&&(!recorded||recorded.severity==='inspect'&&decoded.severity==='discrepancy')?decoded:recorded
 // A placement can look successful before a later exit and return.
 let at=replay.at
 if(issue){
  at=issue.kind==='movement'||issue.kind==='exit'?
   excursionFrame(observed,'both',replay.at,issue.at,issue.through):issue.at
 }else if(replay.status==='block'){
  at=excursionFrame(observed,other(take.command.task.object),0,replay.onset,replay.at)
 }else if(replay.status==='ready'&&report.findings.length){
  at=report.findings[0].at
 }
 const index=observed.findIndex(sample=>sample.t===at)
 const jpeg=take.frames?.[index]
 if(!jpeg||take.samples[index]?.t!==at)return null
 return {takeId:take.id,at,jpeg}
}
