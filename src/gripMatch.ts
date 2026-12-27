import type {Dataset} from './desk.ts'
import {gripTargets} from './grips.ts'
import {plan,splitManifest,type Options} from './training.ts'
import {digest} from './fileDigest.ts'
import {robotChannels} from './recordingLayout.ts'

export const intervals=32
type Grip=ReturnType<typeof gripTargets>[number]
export type Segment=Pick<Grip,'order'|'verb'|'object'|'color'|'frame'|'first'|'endExclusive'|'split'|'review'|'wrist_id'|'boundary'>&{episode:number}
type Profile={segment:Segment,group:string,points:number[][]}
type Candidate={segment:Segment,distance:number}
export type Match={query:Segment,closest:Candidate|null,same:Candidate|null,support:number,agrees:boolean|null}

function segment(g:Grip):Segment{
 const {episode_index:episode,order,verb,object,color,frame,first,endExclusive,split,review,wrist_id,boundary}=g
 return {episode,order,verb,object,color,frame,first,endExclusive,split,review,wrist_id,boundary}
}
export function sameTask(a:Segment,b:Segment){
 return a.verb===b.verb&&a.color===b.color&&a.object===b.object
}
export function segmentKey(s:Pick<Segment,'episode'|'order'>){return s.episode+'-'+s.order}
export function sampleFrame(s:Segment,step:number){
 return s.first+Math.round((s.endExclusive-1-s.first)*step/intervals)
}

function profile(data:Dataset,g:Grip,axes:number[],index:Map<number,number>,split:ReturnType<typeof plan>):Profile{
 const n=index.get(g.episode_index)!
 const {samples,episodeIndex}=data.report.episodes[n],item=split.items[n]
 const size=g.endExclusive-g.first
 if(!item.group||item.split!==g.split||item.episode!==episodeIndex||size<1||g.first<item.first||g.endExclusive>item.endExclusive)
  throw Error('Inconsistent grip interval in episode '+g.episode_index+'.')
 // Preserve the recording clock. Resampling is only for comparing paths.
 const track=samples.slice(g.first,g.endExclusive).map((row,i)=>axes.map(axis=>{
  const v=row.state?.[axis]
  if(row.frame!==g.first+i||v==null||!Number.isFinite(v))throw Error('Missing state in episode '+episodeIndex+'.')
  return v
 }))
 const points=Array.from({length:intervals+1},(_,i)=>{
  const x=(size-1)*i/intervals,k=Math.floor(x)
  const a=track[k],b=track[Math.min(k+1,size-1)]
  return a.map((v,j)=>v+(x-k)*(b[j]-v))
 })
 return {segment:segment(g),group:item.group,points}
}

function distance(a:Profile,b:Profile,arm:boolean){
 let sum=0
 for(let i=0;i<=intervals;i++){
  const x=a.points[i],y=b.points[i]
  for(let k=0;k<x.length;k++)sum+=(x[k]-y[k])**2
 }
 const rms=Math.sqrt(sum/((intervals+1)*(arm?1:a.points[0].length)))
 if(!Number.isFinite(rms))throw Error('Motion values exceed the comparison range.')
 return rms
}

function nearest(query:Profile,training:Profile[],arm:boolean):Match{
 let closest:Candidate|null=null,same:Candidate|null=null
 const groups=new Set<string>()
 for(const other of training){
  const d=distance(query,other,arm)
  // Strict improvement gives exact ties to the first grip in export order.
  if(!closest||d<closest.distance)closest={segment:other.segment,distance:d}
  if(sameTask(query.segment,other.segment)){
   groups.add(other.group)
   if(!same||d<same.distance)same={segment:other.segment,distance:d}
  }
 }
 return {query:query.segment,closest,same,support:groups.size,agrees:closest?sameTask(query.segment,closest.segment):null}
}

export async function compareGrips(data:Dataset,options:Options,withMedia:boolean,signal?:AbortSignal){
 signal?.throwIfAborted()
 if(!options.semantic||!data.field?.annotations)throw Error('Enable training labels to compare grips.')
 const p=data.field.pack,split=plan(data,options),{ur}=robotChannels(p)
 const channels=ur?['robot_x','robot_y','robot_z']:['shoulder_pan.pos','shoulder_lift.pos','elbow_flex.pos','wrist_flex.pos','wrist_roll.pos']
 const axes=channels.map(s=>p.states.indexOf(s))
 const items=split.items.filter(i=>i.split!=='omit')
 const trainGroups=new Set(items.filter(i=>i.split==='train').map(i=>i.group))
 if(items.some(i=>i.split==='validation'&&trainGroups.has(i.group)))throw Error('A recording appears in both partitions.')
 const index=new Map(p.episodes.map((c,i)=>[c.id,i]))
 const profiles=gripTargets(data,split).map(g=>profile(data,g,axes,index,split))
 const training=profiles.filter(t=>t.segment.split==='train')
 const validation=profiles.filter(t=>t.segment.split==='validation')
 const matches:Match[]=[]
 let since=performance.now()
 for(const v of validation){
  if(performance.now()-since>12){
   await new Promise(resolve=>setTimeout(resolve,0))
   since=performance.now()
  }
  signal?.throwIfAborted()
  matches.push(nearest(v,training,ur))
 }
 // Report the actual manifest, even when camera files are referenced or the
 // arrays are disabled. Omit notes, prompts, paths and source recording names.
 const manifest=splitManifest(data,options,split,withMedia&&options.windows?items.length*p.cameras.length:0)
 const manifestSha256=await digest(new TextEncoder().encode(JSON.stringify(manifest,null,2)).buffer)
 signal?.throwIfAborted()
 const report={version:'kinetic.grip-match.v1',manifestSha256,run:data.field.annotations.run,draft:manifest.draft,
  robot:p.robot,channels,points:intervals+1,groupUnit:items.every(i=>i.group.startsWith('source:'))?'recording':
   items.every(i=>i.group.startsWith('episode:'))?'episode':'mixed',
  metric:ur?'RMS Euclidean position distance':'RMS joint difference',
  method:'Linearly interpolate retained states at uniform fractions from first through last sample. Compare each validation grip to training grips only. Exact ties use export order.',
  task:'Same verb, colour and object. Support counts distinct training groups.',
  limits:'Source units. Duration, tool orientation on UR5, scene content and grasp success are outside this metric.',
  training:training.length,validation:validation.length,
  disagreements:matches.filter(r=>r.agrees===false).length,missing:matches.filter(r=>!r.same).length,matches}
 const pending=options.pending?[]:gripTargets(data,plan(data,{...options,pending:true}))
  .filter(g=>g.split==='train'&&g.review==='draft').map(segment)
 return {report,pending,tracks:new Map(profiles.map(t=>[segmentKey(t.segment),t.points]))}
}
export type GripComparison=Awaited<ReturnType<typeof compareGrips>>

// Put missing tasks first. Among equally supported queries, show returns
// and cases where the nearest trajectory has a different task first.
export function priority(rows:Match[]){
 return [...rows].sort((a,b)=>a.support-b.support||Number(b.query.verb==='return')-Number(a.query.verb==='return')||
  Number(a.agrees)-Number(b.agrees)||a.query.episode-b.query.episode||a.query.order-b.query.order)
}
