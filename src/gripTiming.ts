import {motionProfile,profile} from './evidence.ts'
import type {Cycle} from './cycles.ts'
import type {FieldResult} from './field.ts'
import {digest} from './fileDigest.ts'
import {wristCrop} from './recordingLayout.ts'

export const timingMethod={
 version:1,history:15,lookahead:45,window:3,minimumCommand:5,minimumExcursion:0.1,
 midpoint:0.5,late:0.9,wristCrop,
 description:'Relative change in recorded gripper state around a command interval. No contact, success or clock offset is inferred.'
} as const
export const limits={
 brief:'This interval lasts fewer than five samples.',
 baseline:'Too few measured samples before closing.',
 missing:'The recorded gripper state is incomplete.',
 shallow:'The local change is too small compared with the episode range.',
 unstable:'The trace does not sustain both crossings for three samples.'
}
type Reason=keyof typeof limits
type State=readonly (number|null)[]
type Range={high:number,low:number,baseline:number,atImage:number,fraction:number}
export type Travel={reason:Reason|null,range:Range|null,half:number|null,late:number|null}
const unavailable=(reason:Reason):Travel=>({reason,range:null,half:null,late:null})
function median(a:number,b:number,c:number){
 return Math.max(Math.min(a,b),Math.min(Math.max(a,b),c))
}

// Determine the episode range once. Sampling windows never cross the
// previous opening boundary, a release, or the end of the episode.
export function measureTravel(values:State,cycles:Cycle[]):Travel[]{
 let low=Infinity,high=-Infinity
 for(const v of values){
  if(v===null||!Number.isFinite(v))return cycles.map(()=>unavailable('missing'))
  low=Math.min(low,v);high=Math.max(high,v)
 }
 const full=high-low
 const m=timingMethod
 const middle=(i:number)=>median(values[i]!,values[i+1]!,values[i+2]!)
 return cycles.map(({close,open,wrist},index)=>{
  const prior=cycles[index-1]?.open??0
  if(![close,open,wrist].every(Number.isSafeInteger)||close<prior||open>=values.length||wrist<close||wrist>=open||!Number.isFinite(full))
   return unavailable('missing')
  if(open-close<m.minimumCommand)return unavailable('brief')
  const start=Math.max(prior,close-m.history),end=Math.min(open,close+m.lookahead)
  if(close-start<m.window)return unavailable('baseline')
  let baseline=start,top=-Infinity,bottom=Infinity
  for(let i=start;i<=close-m.window;i++){
   const v=middle(i)
   if(v>=top){top=v;baseline=i}
  }
  for(let i=close;i<=end-m.window;i++)bottom=Math.min(bottom,middle(i))
  const span=top-bottom
  if(span<=m.minimumExcursion*full)return unavailable('shallow')
  function crossing(f:number){
   const level=top-f*span
   for(let i=baseline;i<=end-m.window;i++){
    if(Math.max(values[i]!,values[i+1]!,values[i+2]!)<=level)return i
   }
   return null
  }
  const half=crossing(m.midpoint),late=crossing(m.late),atImage=values[wrist]!
  const range={high:top,low:bottom,baseline,atImage,fraction:(top-atImage)/span}
  return {range,half,late,reason:half===null||late===null?'unstable':null}
 })
}

export function gripTiming({field,report}:FieldResult){
 // Reuse the mining intervals without granting permission to label a new task.
 // A local selection stays unlabelled until a matching result is attached.
 let layout:ReturnType<typeof profile>
 try{layout=field.annotations?profile({field,report}):motionProfile({field,report})}catch{return}
 if(report.episodes.some(e=>e.samples.some(s=>!Number.isFinite(s.state?.[layout.gripperState]))))return
 const {gripperState,gripperAction,wrist,events,p,ur}=layout
 const labelled=!!field.annotations
 const rows=events.flatMap((cycles,n)=>{
  const clip=p.episodes[n],cam=clip.cameras[wrist],label=field.annotations?.labels[n]
  const signal=report.episodes[n].samples.map(s=>s.state?.[gripperState]??null)
  const travel=measureTravel(signal,cycles)
  return cycles.map((event,i)=>{
   const active=label?.events[i]
   const match=label?.episode===clip.id&&active?.close===event.close&&active.open===event.open&&active.frame===event.wrist
   return {
    episode:clip.id,order:i,...event,
    image:{camera:p.cameras[wrist],clipSha256:cam.sha256,sourceFrame:cam.first+event.wrist,
     clef:match?{id:active.model.id,color:active.color}:null},
    travel:travel[i]
   }
  })
 })
 if(!rows.length||labelled&&rows.some(r=>!r.image.clef))return
 const measured=rows.filter(r=>!r.travel.reason)
 const before=measured.filter(isBefore)
 return {rows,wrist,gripperAction,gripperState,binary:ur,
  summary:{intervals:rows.length,measured:measured.length,beforeHalf:before.length,limited:rows.length-measured.length}}
}
export type Timing=NonNullable<ReturnType<typeof gripTiming>>
export type TimedGrip=Timing['rows'][number]
export function isBefore(row:{wrist:number,travel:Travel}){
 return !row.travel.reason&&row.travel.half!==null&&row.wrist<row.travel.half
}

export async function timingJSON(d:FieldResult){
 const audit=gripTiming(d)
 if(!audit)throw Error('No compatible gripper trace is available.')
 const {pack:p,manifestHash,annotations}=d.field
 const csvSha256=await digest(new TextEncoder().encode(p.csv).buffer)
 const {gripperAction,gripperState,wrist,binary,rows,summary}=audit
 return JSON.stringify({version:'kinetic.grip-timing.v1',method:timingMethod,
  source:{repo:p.repo,revision:p.revision,license:p.license,robot:p.robot,format:p.format,
   fps:p.fps,csvSha256,manifestSha256:manifestHash??d.field.pinnedSha256??null,run:annotations?.run??null,
   action:{index:gripperAction,name:p.actions[gripperAction]},state:{index:gripperState,name:p.states[gripperState]},
   camera:{index:wrist,name:p.cameras[wrist]},interval:binary?'binary':'estimated'},
  summary,rows},null,2)+'\n'
}

// Never load decisions, commands or paths from the file being checked.
export async function verifyTiming(d:FieldResult,file:Blob){
 const expected=new TextEncoder().encode(await timingJSON(d))
 if(file.size!==expected.length)return false
 const incoming=new Uint8Array(await file.arrayBuffer())
 return expected.every((v,i)=>v===incoming[i])
}
