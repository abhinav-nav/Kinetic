import {validateSource,verifyLocalSource,type LocalSource} from './localSource.ts'
import {checkMotionLayout,robotChannels} from './recordingLayout.ts'
import {auditTrajectory,motionThreshold,type TrajectoryEpisode as Episode,type TrajectoryReport as Report,type TrajectoryIssue as Issue} from './trajectoryAudit.ts'

export const collections={
 d1v1:{name:'SO-101 · Blue cube',id:'lsalomme/so101-d1v1-cube-pick-place',revision:'e1f5a9e312bcef6686021c386e0b5eab6c61f32c'},
 ur5:{name:'UR5 · Two-object sort',id:'EvntCN/ur5-pickplace-2obj',revision:'cf97f1fe4c89049a58195ff6ef3c95fbaf079f39'},
 so101:{name:'SO-101 · Cube transfer',id:'Z0217/so101-pick-cube-dataset',revision:'b9561855e37f51239ef81539744063e2039aacea'}
}
export type Key=keyof typeof collections
export type Camera={file:string,first:number,original:string,sha256:string,repeats:number[]}
export type Clip={id:number,frames:number,source:string|null,part:string|null,task:string,cameras:Camera[]}
export type Pack={version:'kinetic.field.v1',batch?:{totalEpisodes:number,totalFrames:number},local?:LocalSource,name:string,repo:string,revision:string,license:string,robot:string,format:string,fps:number,frames:number,
 actions:string[],states:string[],cameras:string[],episodes:Clip[],csv:string}
type Inspection={summary:ReturnType<typeof import('./evidence.ts').planMining>['summary']}|{reason:string}
export type Field={pack:Pack,documents?:File[],manifestHash?:string,pinnedSha256?:string,inspection?:Inspection,annotations?:import('./semantic.ts').AnnotationSet,key?:Key,files?:Map<string,File>}
export type FieldResult={report:Report,field:Field}
export function sourceURL(p:Pack){return p.local?'local:sha256:'+p.revision:'https://huggingface.co/datasets/'+p.repo+'/tree/'+p.revision}
export function orientationChange(a:number[],b:number[]){
 function quaternion(v:number[]){
  const angle=Math.hypot(...v)
  const k=angle===0?.5:Math.sin(angle/2)/angle
  return [Math.cos(angle/2),...v.map(n=>n*k)]
 }
 const q=quaternion(a),r=quaternion(b)
 const dot=q.reduce((s,x,i)=>s+x*r[i],0)
 return 2*Math.acos(Math.min(1,Math.abs(dot)))*180/Math.PI
}
// Resolve the three calibrated UR5 rotation-vector components in x,y,z order.
// Scalar changes in these components are not physical joint velocities.
type Channels=ReturnType<typeof robotChannels>
function rotations(ep:Episode,rotation:NonNullable<Channels['rotation']>){
 const changes:Issue[]=[]
 for(const source of ['state','action'] as const){
  const steps:{distance:number,angle:number,axis:number,i:number}[]=[]
  for(let i=1;i<ep.samples.length;i++){
   const a=ep.samples[i-1],b=ep.samples[i]
   if(b.frame!==a.frame+1||b.time<=a.time)continue
   const axes=rotation[source]
   const x=axes.map(j=>a[source]?.[j]),y=axes.map(j=>b[source]?.[j])
   if(x.some(n=>n==null)||y.some(n=>n==null))continue
   const diff=x.map((v,j)=>Math.abs(v!-y[j]!)),distance=Math.hypot(...diff)
   const angle=orientationChange(x as number[],y as number[])
   steps.push({i,distance,angle,axis:axes[diff.indexOf(Math.max(...diff))]})
  }
  // |q1·q2| removes sign ambiguity. The 1e-5° floor avoids acos noise at rest.
  const {limit,count}=motionThreshold(steps.map(v=>v.angle),1e-5,0)
  for(const {distance,angle,axis,i} of steps){
   const a=ep.samples[i-1],b=ep.samples[i]
   const wrap=distance>Math.PI&&angle<=5
   if(!wrap&&!(count>=8&&angle>limit))continue
   const label=source==='state'?'Measured':'Target'
   changes.push({episodeIndex:ep.episodeIndex,kind:wrap?'rotation_wrap':'rotation_step',severity:'inspect',source,
    axis,startFrame:a.frame,endFrame:b.frame,startSec:a.time,endSec:b.time,
    message:wrap?label+' rotation vector changed by '+distance.toFixed(3)+' rad. Equivalent orientation change is '+angle.toFixed(2)+'°. Check the encoding before rejecting the motion.':
     label+' tool orientation changed by '+angle.toFixed(2)+'° in one step. This episode’s review threshold is '+limit.toFixed(2)+'°.'})
  }
 }
 return changes
}
export function alignChannels(report:Report,layout:Channels){
 const {rotation,actionByState}=layout
 for(const e of report.episodes){
  e.actionByState=actionByState
  if(!rotation)continue
  const angular=rotations(e,rotation)
  const scalar=e.issues.filter(x=>x.kind!=='rotation_wrap'&&x.kind!=='rotation_step'&&
   !(x.kind.endsWith('_jump')&&x.axis!=null&&x.source&&rotation[x.source].includes(x.axis)))
  e.issues=[...angular.filter(x=>x.kind==='rotation_wrap'),...angular.filter(x=>x.kind==='rotation_step'),...scalar]
  if(e.status!=='hold')e.status=e.issues.length?'inspect':'clean'
 }
 report.issues=report.episodes.flatMap(e=>e.issues)
}
export function fieldData(p:Pack,key?:Key,files?:Map<string,File>):FieldResult{
 const reject=()=>{throw Error('The Kinetic field manifest and recordings do not match. Check the complete folder.')}
 if(p?.version!=='kinetic.field.v1'||typeof p.csv!=='string'||typeof p.name!=='string'||!p.name.trim()||
    typeof p.license!=='string'||typeof p.robot!=='string'||typeof p.format!=='string'||
    !Number.isFinite(p.fps)||p.fps<1||p.fps>120||!Array.isArray(p.episodes)||![p.actions,p.states,p.cameras].every(a=>Array.isArray(a)&&a.length&&a.length<=64&&a.every(s=>typeof s==='string'&&!!s.trim()&&s.length<=180)))reject()
 validateSource(p)
 if(key&&(p.repo!==collections[key].id||p.revision!==collections[key].revision||p.license!=='CC-BY-4.0'))reject()
 const report=auditTrajectory(p.csv,{fps:p.fps})
 if(report.format!=='csv'||report.synthetic||!p.csv.startsWith('episode_index,frame_index,timestamp,task_index,')||
    p.csv.trimEnd().split(/\r?\n/).length!==p.frames+1)reject()
 if(report.episodeCount!==p.episodes.length||report.frameCount!==p.frames)reject()
 if(p.batch!==undefined){
  const b=p.batch
  if(!b||!Number.isInteger(b.totalEpisodes)||b.totalEpisodes<p.episodes.length||b.totalEpisodes>10000||
     !Number.isInteger(b.totalFrames)||b.totalFrames<p.frames+b.totalEpisodes-p.episodes.length||
     b.totalFrames>5000000||b.totalEpisodes===p.episodes.length&&b.totalFrames!==p.frames)reject()
 }
 const seen=new Set<string>()
 const rows=p.csv.trimEnd().split(/\r?\n/)
 let offset=1
 for(const [i,e] of report.episodes.entries()){
  const c=p.episodes[i]
  if(!c||typeof c.task!=='string'||(c.source!=null&&typeof c.source!=='string')||(c.part!=null&&typeof c.part!=='string')||
    e.episodeIndex!==c.id||e.frameCount!==c.frames||e.actionWidth!==p.actions.length||e.stateWidth!==p.states.length||
    !Array.isArray(c.cameras)||c.cameras.length!==p.cameras.length||
    e.samples.some((v,n)=>!rows[offset+n]?.startsWith(c.id+','+n+',')||v.frame!==n||Math.abs(v.time*p.fps-n)>.1))reject()
  offset+=c.frames
  for(const cam of c.cameras){
   if(typeof cam.original!=='string'||!/^field-[a-z0-9-]+-\d+-\d+\.mp4$/.test(cam.file)||seen.has(cam.file)||!Number.isSafeInteger(cam.first)||cam.first<0||
     !/^[a-f0-9]{64}$/.test(cam.sha256)||!Array.isArray(cam.repeats)||cam.repeats.some((n,j)=>!Number.isSafeInteger(n)||n<1||n>=c.frames||(j>0&&n<=cam.repeats[j-1]))||
     (files&&!files.has(cam.file)))reject()
   seen.add(cam.file)
  }
 }
 if(key)alignChannels(report,robotChannels(p))
 return {field:{pack:p,key,files},report}
}
export async function loadField(key:Key):Promise<FieldResult>{
 const res=await fetch('/assets/field-'+key+'.json')
 if(!res.ok)throw Error('The recording index could not be loaded. Check the station and retry.')
 const bytes=await res.arrayBuffer()
 const result=fieldData(JSON.parse(new TextDecoder().decode(bytes)),key)
 const {attach}=await import('./mining.ts')
 await attach(result,bytes,key)
 return result
}
export async function importFolder(files:File[]){
 const manifests=files.filter(f=>/^field-[a-z0-9-]+\.json$/.test(f.name))
 if(manifests.length!==1||manifests[0].size>15*1024*1024)throw Error('Choose one prepared folder containing a field manifest and camera files.')
 const map=new Map<string,File>()
 for(const f of files.filter(x=>x.name.endsWith('.mp4'))){
  if(map.has(f.name))throw Error('Folder contains conflicting camera names.')
  map.set(f.name,f)
 }
 const bytes=await manifests[0].arrayBuffer()
 const d=fieldData(JSON.parse(new TextDecoder().decode(bytes)),undefined,map)
 await verifyLocalSource(d.field.pack)
 for(const clip of d.field.pack.episodes)for(const cam of clip.cameras){
  const f=map.get(cam.file)!
  if(f.size>64*1024*1024)throw Error('A camera clip exceeds 64 MiB.')
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer()))
  if(Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')!==cam.sha256)throw Error('Camera file does not match its manifest.')
 }
 const labels=files.filter(f=>f.name==='kinetic-labels.json')
 if(labels.length>1)throw Error('Choose a folder with only one kinetic-labels.json file.')
 d.field.documents=[manifests[0],...labels]
 d.field.manifestHash=await (await import('./fileDigest.ts')).digest(bytes)
 if(labels.length)await (await import('./sidecar.ts')).importLabels(d,bytes,labels[0])
 else{
  const {planMining}=await import('./evidence.ts')
  try{
   const {summary,layout}=planMining(d)
   alignChannels(d.report,layout)
   d.field.inspection={summary}
  }catch(error){
   d.field.inspection={reason:error instanceof Error?error.message:'Unrecognized recording profile.'}
   // An unseen task may still have a known physical channel map. Never
   // compare the gripper sensor to a joint command by column position.
   try{
    const {actionByState}=checkMotionLayout(d.field.pack)
    for(const episode of d.report.episodes)episode.actionByState=actionByState
   }catch{/* Unknown layout. Retain the generic axis viewer. */}
  }
 }
 return d
}
export function boundaries(e:Episode,context=6){
 let a=0,b=e.frameCount
 if(e.status!=='hold')for(const issue of e.issues){
  if(issue.kind!=='idle_edge')continue
  if(issue.startFrame===e.firstFrame&&issue.endFrame===e.lastFrame)return {a:0,b:e.frameCount}
  if(issue.startFrame===e.firstFrame)a=Math.max(0,issue.endFrame-e.firstFrame-context)
  if(issue.endFrame===e.lastFrame)b=Math.min(b,issue.startFrame-e.firstFrame+1+context)
 }
 return a<b?{a,b}:{a:0,b:e.frameCount}
}
export function fieldStats({field,report}:FieldResult){
 const {pack}=field
 const groups=new Map<string,number[]>()
 let trim=0,repeats=0,edge=0,whileChanged=0
 for(const [i,e] of report.episodes.entries()){
  const c=pack.episodes[i]
  if(c.source)groups.set(c.source,[...groups.get(c.source)??[],c.id])
  const {a,b}=boundaries(e)
  trim+=a+e.frameCount-b
  if(a||b<e.frameCount)edge++
  for(const cam of c.cameras)for(const n of cam.repeats){
   repeats++
   if(e.samples[n].state?.some((x,j)=>x!==e.samples[n-1].state?.[j]))whileChanged++
  }
 }
 const wraps=report.issues.filter(x=>x.kind==='rotation_wrap')
 return {trim,edge,repeats,whileChanged,groups:groups.size,pairs:[...groups.values()].filter(g=>g.length>1).length,
  measured:wraps.filter(x=>x.source==='state').length,commanded:wraps.filter(x=>x.source==='action').length}
}
