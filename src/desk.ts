import {auditTrajectory,trajectoryDemo,type TrajectoryEpisode as Episode,type TrajectoryIssue as Issue,type TrajectoryReport as Report} from './trajectoryAudit.ts'

export type Decision='keep'|'exclude'
export type Review={decision?:Decision,note?:string}
export type Dataset={report:Report,file?:File,name:string,checks:Record<number,Review>,episode:number}
export function dataset(text=trajectoryDemo(),file?:File):Dataset{
 const report=auditTrajectory(text)
 const episode=report.episodes.findIndex(e=>e.status==='hold')
 const first=report.episodes.findIndex(e=>e.status==='inspect')
 return {name:file?.name??'Robot arm · Reach',file,report,checks:{},episode:episode>=0?episode:Math.max(0,first)}
}
export function reviewFile(data:Dataset){
 const {report,checks}=data
 return {
  version:'kinetic.decisions.v1',synthetic:report.synthetic,source:data.file?'local':'reach-example',
  frameCount:report.frameCount,episodeCount:report.episodeCount,
  episodes:report.episodes.map(e=>{
   const review=checks[e.episodeIndex]
   return {episode:e.episodeIndex,frames:e.frameCount,firstFrame:e.firstFrame,lastFrame:e.lastFrame,status:e.status,
    decision:review?.decision??'pending',note:review?.note?.trim()||undefined,issues:e.issues}
  })
 }
}
export function decide(data:Dataset,decision:Decision|undefined):Dataset{
 const id=data.report.episodes[data.episode].episodeIndex
 if(decision==='keep'&&data.report.episodes[data.episode].status==='hold')throw Error('Resolve the data integrity issue before keeping this episode.')
 const checks={...data.checks,[id]:{...data.checks[id],decision}}
 const rows=data.report.episodes
 let next=data.episode
 if(decision)for(let i=1;i<rows.length;i++){
  const index=(data.episode+i)%rows.length
  if(!checks[rows[index].episodeIndex]?.decision){next=index;break}
 }
 return {...data,checks,episode:next}
}
export const names:Record<Issue['kind'],string>={
 missing_frames:'Missing frames',timing_gap:'Timing gap',time_order:'Clock order',frame_order:'Frame order',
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
export function series(e:Episode,axis:number){
 const {fraction}=scale(e)
 const values=e.samples.map(s=>[s.action[axis]??null,s.state?.[axis]??null])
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
