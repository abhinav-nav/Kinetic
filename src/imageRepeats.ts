import type {Camera,FieldResult} from './field.ts'
import type {TrajectorySample} from './trajectoryAudit.ts'
import {gripTiming,type Timing,type TimedGrip} from './gripTiming.ts'
import {robotChannels} from './recordingLayout.ts'
import {digest} from './fileDigest.ts'

// A repeat at n means exactly equal decoded source pixels at n-1 and n.
// Stay inside this episode even when adjacent episodes use the same file.
export function repeatSpan(camera:Camera,frame:number,frames:number){
 const index=camera.repeats.indexOf(frame)
 if(index<0)return
 let start=index,end=index
 while(start>0&&camera.repeats[start-1]===camera.repeats[start]-1)start--
 while(end+1<camera.repeats.length&&camera.repeats[end+1]===camera.repeats[end]+1)end++
 const first=camera.repeats[start]-1,last=camera.repeats[end]
 return {first,last,next:last+1<frames?last+1:null}
}

// Compare each transition inside the equal-image interval. Do not infer a
// velocity, rank joints with different units, or include the next image.
function changes(samples:TrajectorySample[],first:number,last:number,kind:'action'|'state',names:string[]){
 const deltas=names.map((name,index)=>({index,name,count:0,peak:null as {frame:number,from:number,to:number,delta:number}|null}))
 let steps=0
 for(let n=first+1;n<=last;n++){
  const a=samples[n-1][kind],b=samples[n][kind]
  if(!a||!b||a.length!==names.length||b.length!==names.length||a.includes(null)||b.includes(null))return null
  let changed=false
  for(const channel of deltas){
   const from=a[channel.index]!,to=b[channel.index]!
   if(from===to)continue
   const delta=to-from
   if(!Number.isFinite(delta))return null
   changed=true
   channel.count++
   if(!channel.peak||Math.abs(delta)>Math.abs(channel.peak.delta))channel.peak={frame:n,from,to,delta}
  }
  if(changed)steps++
 }
 return {steps,deltas}
}

export function repeatedGrips(data:FieldResult,audit:Timing){
 const {pack}=data.field
 const indices=new Map(pack.episodes.map((ep,i)=>[ep.id,i]))
 const out=new Set<TimedGrip>()
 for(const item of audit.rows){
  const ep=pack.episodes[indices.get(item.episode)!]
  if(ep.cameras[audit.wrist].repeats.includes(item.wrist))out.add(item)
 }
 return out
}

export function repeatEvidence(data:FieldResult,audit:Timing,item:TimedGrip){
 const {pack}=data.field
 const i=pack.episodes.findIndex(e=>e.id===item.episode)
 const ep=pack.episodes[i],cam=ep.cameras[audit.wrist]
 const span=repeatSpan(cam,item.wrist,ep.frames)
 if(!span||item.image.clipSha256!==cam.sha256||item.image.sourceFrame!==cam.first+item.wrist)
  throw Error('Reopen the recording and choose a repeated wrist frame.')
 const {first,last,next}=span
 const samples=data.report.episodes[i].samples
 function row(n:number){
  return {frame:n,sourceFrame:cam.first+n,action:samples[n].action[audit.gripperAction],
   state:samples[n].state![audit.gripperState],time:samples[n].time}
 }
 const action=changes(samples,first,last,'action',pack.actions)
 const state=changes(samples,first,last,'state',pack.states)
 const map=robotChannels(pack).actionByState
 const channels=map.map((id,axis)=>({axis,name:pack.states[axis],action:id===null?null:action?.deltas[id]??null,
  state:state?.deltas[axis]??null})).filter(c=>c.action?.count||c.state?.count)
 const other=ep.cameras.findIndex((_,j)=>j!==audit.wrist)
 const peer=ep.cameras[other]
 return {
  episode:item.episode,order:item.order,close:item.close,open:item.open,
  camera:audit.wrist,clipSha256:cam.sha256,clef:item.image.clef,
  first:row(first),sample:row(item.wrist),last:row(last),next:next===null?null:row(next),
  actionChanges:action?.steps??null,stateChanges:state?.steps??null,channels,
  other:peer?{camera:other,view:pack.cameras[other],sourceFrame:peer.first+item.wrist,
   repeats:peer.repeats.includes(item.wrist),clipSha256:peer.sha256}:null
 }
}

export async function repeatJSON(data:FieldResult){
 const audit=gripTiming(data)
 if(!audit)throw Error('Select a calibrated recording.')
 const {field}=data,p=field.pack
 const results=Array.from(repeatedGrips(data,audit),item=>repeatEvidence(data,audit,item))
 const hash=(s:string)=>digest(new TextEncoder().encode(s).buffer)
 const report={
  version:'kinetic.wrist-repeats.v1',
  method:'At the selected grip frame the source pixels match the previous frame. First and last are inclusive. Changes count adjacent steps with a difference in any channel inside the run. Each changed channel includes the largest absolute step with its sign and ending frame. Ties use the first occurrence. Next is the first distinct image in this episode. No inference of contact or clock offset.',
  source:{fps:p.fps,manifestSha256:field.manifestHash??field.pinnedSha256??null,run:field.annotations?.run??null,
   csvSha256:await hash(p.csv),camera: p.cameras[audit.wrist],gripperAction:audit.gripperAction,gripperState:audit.gripperState},
  scope:'All grip samples in this recording set, before review filters, exclusions or trimming.',
  intervals:audit.rows.length,repeated:results.length,episodes:new Set(results.map(r=>r.episode)).size,results
 }
 return JSON.stringify(report,null,2)+'\n'
}

export async function verifyRepeats(data:FieldResult,file:Blob){
 const bytes=new TextEncoder().encode(await repeatJSON(data))
 if(bytes.length!==file.size)return false
 const other=new Uint8Array(await file.arrayBuffer())
 return bytes.every((x,i)=>x===other[i])
}
