import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowUpRight,ChevronLeft,ChevronRight,Download,ListFilter} from 'lucide-react'
import type {Dataset} from './desk.ts'
import type {Options} from './training.ts'
import type {Field} from './field.ts'
import type {Visit} from './SplitReviews.tsx'
import {cameraRoles} from './recordingLayout.ts'
import {followPair} from './pairClock.ts'
import {compareGrips,intervals,priority,sameTask,sampleFrame,segmentKey,type GripComparison,type Segment} from './gripMatch.ts'
import {download} from './archive.ts'
import checker from '../scripts/semantic/grip_match.py?raw'
import './gripMatch.css'

const title=(s:Segment)=>(s.verb==='return'?'Return':'Place')+' '+s.color+' '+s.object
const name=(s:Segment)=>'Ep '+s.episode+' · Grip '+(s.order+1)
const metric=(n:number)=>n.toFixed(6)
export type MatchChoice={query?:string,filter?:'conflict'|'missing',task:boolean,scene:boolean,step?:number,axis:number}
export const initialChoice:MatchChoice={task:false,scene:false,axis:0}
type Inspect=(s:Segment,frame:number,camera:number,pending?:boolean)=>void
type Props={data:Dataset,options:Options,withMedia:boolean,identity:object,back:()=>void,
 choice:MatchChoice,choose:(c:MatchChoice)=>void,open:(v:Omit<Visit,'back'>)=>void}

function Still({field,n,frame,camera}:{field:Field,n:number,frame:number,camera:number}){
 const ref=useRef<HTMLVideoElement>(null)
 const [ready,mark]=useState<number>(),[failed,fail]=useState(false),[attempt,retry]=useState(0)
 const clip=field.pack.episodes[n],cam=clip.cameras[camera]
 useEffect(()=>{
  const video=ref.current!,local=field.files?.get(cam.file)
  if(field.files&&!local){fail(true);return}
  const url=local?URL.createObjectURL(local):'/assets/'+cam.file
  video.src=url
  return ()=>{video.pause();video.removeAttribute('src');video.load();if(local)URL.revokeObjectURL(url)}
 },[cam,field,attempt])
 useEffect(()=>{
  const video=ref.current!
  // This is a still seek on one clip. Each grip has its own clock.
  return followPair([video],{from:frame,through:frame,playing:false,frames:clip.frames,fps:field.pack.fps,
   read:r=>{mark(r.phase==='still'?r.frame:undefined);if(r.phase==='error')fail(true)},stop:()=>{}})
 },[cam,clip,field,frame,attempt])
 return <div className="gm-image">
  <video ref={ref} muted playsInline preload="auto" disablePictureInPicture aria-label={'Episode '+clip.id+' frame '+frame} data-ready={!failed&&ready===frame}/>
  {failed?<button onClick={()=>{fail(false);mark(undefined);retry(v=>v+1)}}>Retry frame</button>:
   ready!==frame?<span>Seeking…</span>:<span>{cam.repeats.includes(frame)&&'Repeat · '}F{frame}</span>}
 </div>
}

function Pane({field,s,camera,step,inspect}:{field:Field,s:Segment,camera:number,step?:number,inspect:Inspect}){
 const n=field.pack.episodes.findIndex(c=>c.id===s.episode)
 const frame=step===undefined?s.frame:sampleFrame(s,step)
 const train=s.split==='train',part=train?'Train':'Validation'
 const outside=frame<s.first||frame>=s.endExclusive
 return <div className="gm-pane" data-train={train}>
  <div className="gm-side"><span>{part}</span> · {name(s)}</div>
  <b>{title(s)}</b>
  <Still key={n+'-'+camera} {...{field,n,frame,camera}}/>
  <div className="gm-length">F{s.first}–{s.endExclusive-1} · {s.endExclusive-s.first} rows{outside?' · Evidence outside trim':''}</div>
  <button onClick={()=>inspect(s,frame,camera)} aria-label={'Inspect '+part.toLowerCase()+' episode '+s.episode+' frame '+frame}>Inspect F{frame} <ArrowUpRight/></button>
 </div>
}

function Plot({query,other,result,choice,choose}:{query:Segment,other?:Segment,result:GripComparison,choice:MatchChoice,choose:Props['choose']}){
 const {axis,step}=choice
 const channels=result.report.channels
 const grips=[query,...(other?[other]:[])]
 const lines=grips.map(s=>result.tracks.get(segmentKey(s))!.map(v=>v[axis]))
 const min=Math.min(...lines.flat()),max=Math.max(...lines.flat())
 const x=(i:number)=>5+490*i/intervals
 const y=(v:number)=>max===min?35:64-(v-min)*58/(max-min)
 function marker(k:number){
  if(step!==undefined)return {step,value:lines[k][step]}
  const g=grips[k]
  if(g.frame<g.first||g.frame>=g.endExclusive)return
  const i=(g.frame-g.first)*intervals/Math.max(1,g.endExclusive-1-g.first)
  const a=lines[k][Math.floor(i)],b=lines[k][Math.ceil(i)]
  return {step:i,value:a+(i-Math.floor(i))*(b-a)}
 }
 const marks=lines.map((_,k)=>marker(k))
 const fmt=(v:number)=>v.toFixed(4)
 return <div className="gm-chart">
  <div className="gm-flex">
   <select aria-label="Measured channel" value={axis} onChange={e=>choose({...choice,axis:+e.target.value})}>
    {channels.map((s,i)=><option key={s} value={i}>{s}</option>)}
   </select>
   <span>{step===undefined?marks.some(v=>!v)?'Measured path':'Dots at Clef samples':Math.round(step*100/intervals)+'% of grip'}</span>
  </div>
  <svg viewBox="0 0 500 70" preserveAspectRatio="none" aria-label={'Measured '+channels[axis]+' from first to last retained row'} role="img">
   {[6,35,64].map(h=><line key={h} x1="5" x2="495" y1={h} y2={h} stroke="#dbe3ec"/>)}
   {step!==undefined&&<line x1={x(step)} x2={x(step)} y1="0" y2="70" stroke="#344b69" strokeDasharray="3 2"/>}
   {lines.map((line,k)=><g key={k} stroke={k?'#ac5319':'#1f65ad'}>
    <polyline fill="none" vectorEffect="non-scaling-stroke" strokeWidth="2" strokeDasharray={k?'5 3':undefined} points={line.map((v,i)=>x(i)+','+y(v)).join(' ')}/>
    {marks[k]&&<circle cx={x(marks[k].step)} cy={y(marks[k].value)} r="4" vectorEffect="non-scaling-stroke" strokeWidth="2" fill="white"/>}
   </g>)}
  </svg>
  <input type="range" aria-label="Grip progress" aria-valuetext={step===undefined?'Independent Clef samples':Math.round(step*100/intervals)+' percent'} min={0} max={intervals} value={step??0}
   onPointerDown={()=>{if(step===undefined)choose({...choice,step:0})}}
   onKeyDown={e=>{if(e.key==='Home')choose({...choice,step:0})}}
   onChange={e=>choose({...choice,step:+e.target.value})}/>
  <div className="gm-flex gm-scale">{step===undefined?<><span>Start</span><span>{fmt(min)} to {fmt(max)}</span><span>End</span></>:
   <><b>Validation {fmt(lines[0][step])}</b>{lines[1]&&<b>Train {fmt(lines[1][step])}</b>}</>}</div>
 </div>
}

function Comparison({result,data,choice,choose,open}:Pick<Props,'data'|'choice'|'choose'|'open'>&{result:GripComparison}){
 const {report:r,pending}=result
 const field=data.field!,p=field.pack,views=cameraRoles(p)
 const all=priority(r.matches)
 const filter=choice.filter==='conflict'&&r.disagreements?'conflict':choice.filter==='missing'&&r.missing?'missing':undefined
 const rank=filter?all.filter(v=>filter==='conflict'?v.agrees===false:!v.same):all
 const toggle=(f:MatchChoice['filter'])=>choose({...choice,filter:f===filter?undefined:f,query:undefined,task:false,step:undefined})
 const index=Math.max(0,rank.findIndex(m=>segmentKey(m.query)===choice.query))
 const row=rank[index]
 if(!row)return <p>No validation grips remain. Review more validation episodes or adjust trimming in Export ZIP.</p>
 const {query,support,closest,same}=row
 const task=!!same&&choice.task,selected=task?same:closest
 const candidate=selected?.segment
 const unit=r.groupUnit==='mixed'?'group':r.groupUnit
 const camera=choice.scene?views.external:views.wrist
 const change=(i:number)=>choose({...choice,query:segmentKey(rank[i].query),step:undefined,task:false})
 const inspect:Inspect=(s,frame,view,unreviewed=false)=>{
  choose({...choice,query:segmentKey(query)})
  const n=p.episodes.findIndex(c=>c.id===s.episode)
  open({target:{n,episode:s.episode,frame,camera:view,split:unreviewed?'omit':s.split},
   grip:{label:title(s),pending:unreviewed},checks:data.checks})
 }
 const suggestion=!same?pending.find(s=>sameTask(query,s)):undefined
 return <>
  <div className="gm-flex gm-summary">
   {r.disagreements>0?<button aria-pressed={filter==='conflict'} onClick={()=>toggle('conflict')} aria-label="Filter by different task">
    <ListFilter/>{r.validation===1?'Nearest path has a different task':r.disagreements+' of '+r.validation+' nearest paths differ in task'}
   </button>:<b>{!r.training?'No training grips yet':r.validation===1?'Nearest path has the same task':'All '+r.validation+' nearest paths match their tasks'}</b>}
   {r.missing>0?<button aria-pressed={filter==='missing'} onClick={()=>toggle('missing')} aria-label="Filter by missing support"><ListFilter/>{r.missing} without a task match</button>:
    <span>All tasks covered</span>}
  </div>
  {filter&&<div className="gm-filter">{index+1} of {rank.length} · {filter==='missing'?'No support':'Different tasks'} <button onClick={()=>choose({...choice,query:segmentKey(query),filter:undefined})}>Show all grips</button></div>}
  <div className="gm-picker">
   <button aria-label="Previous validation grip" disabled={!index} onClick={()=>change(index-1)}><ChevronLeft/></button>
   <select aria-label="Validation grip" value={index} onChange={e=>change(+e.target.value)}>
    {rank.map(({query:q,support},i)=><option key={segmentKey(q)} value={i}>{name(q)} · {title(q)} · {support} {unit}{support===1?'':'s'}</option>)}
   </select>
   <button aria-label="Next validation grip" disabled={index===rank.length-1} onClick={()=>change(index+1)}><ChevronRight/></button>
  </div>
  <div className="gm-modes" role="group" aria-label="Select training match">
   <button aria-label="Closest path" aria-pressed={!task} disabled={!closest} onClick={()=>choose({...choice,task:false})}>Closest path<span>{closest?metric(closest.distance):'No training data'}</span></button>
   <button aria-label="Same task" aria-pressed={task} disabled={!same} onClick={()=>choose({...choice,task:true})}>Same task<span>{same?metric(same.distance):'No example'}</span></button>
  </div>
  <p className="gm-note">{r.metric} in source units. {support===0?'No training '+unit+' covers this task.':support===1?'Only one training '+unit+' covers this task.':support+' training '+unit+'s cover this task.'}</p>
  {r.training>0&&r.matches.length>1&&r.matches.every(m=>sameTask(m.query,query))&&<p className="gm-note">All validation grips have this task. Agreement alone cannot show whether motion distinguishes tasks.</p>}
  <div className="gm-panes">
   <Pane field={field} s={query} camera={camera} step={choice.step} inspect={inspect}/>
   {candidate?<Pane field={field} s={candidate} camera={camera} step={choice.step} inspect={inspect}/>:<div className="gm-empty">Review training episodes to compare measurements.</div>}
  </div>
  {suggestion&&<div className="gm-suggestion">
   <p>No matching training grip. A pending proposal names the same task.</p>
   <button onClick={()=>inspect(suggestion,suggestion.frame,views.wrist,true)}>Review episode {suggestion.episode} · F{suggestion.frame} <ArrowUpRight/></button>
  </div>}
  <div className="gm-flex gm-controls">
   <div><button aria-pressed={choice.step===undefined&&!choice.scene} onClick={()=>choose({...choice,scene:false,step:undefined})}>Clef frames</button>
    <button aria-pressed={choice.step!==undefined} onClick={()=>choose({...choice,step:choice.step??16})}>Align paths</button></div>
   {views.external!==views.wrist&&<button onClick={()=>choose({...choice,scene:!choice.scene})}>{choice.scene?'Show wrist':'Show scene'}</button>}
  </div>
  <Plot query={query} other={candidate} {...{result,choice,choose}}/>
  <p className="gm-note">{choice.step===undefined?(choice.scene?'Scene at each Clef sample.':'Wrist frames used by Sarvam Clef.')+' Drag the slider to compare equal fractions of each grip.':'Interpolated states at equal progress. Each camera shows the nearest recorded frame.'}</p>
  <details><summary>How the match works · {r.training} training grips</summary>
   <p>Kinetic samples 33 evenly spaced positions from the first to the last retained row. The blue line is validation. The dashed orange line is training. Distance uses {p.robot==='ur5'?'measured tool XYZ positions':'five measured joint channels'} in the source units. It ignores elapsed time and scene content.</p>
   <p>Same task requires the same verb, colour and object in the grip labels. A proposed return needs earlier wrist evidence and a matching scene change. Neither distance nor labels establish successful contact. {p.robot!=='ur5'&&'SO-101 grip boundaries are estimates. '}{r.groupUnit!=='recording'&&'Some source IDs are missing. Shared runs across episodes cannot be ruled out.'}</p>
   <p>The comparison uses the current export selection. A stricter wrist score experiment never changes this selection.</p>
  </details>
  <div className="gm-footer">
   <button onClick={()=>download('kinetic-grip-match.json',JSON.stringify(r,null,2))}><Download/>Grip match JSON</button>
   <details><summary>Verify with Python</summary>
    <p>The report covers all validation grips, including hidden results. Save the matching split, extract it and place the JSON and checker beside its trusted read_training.py. Use Python 3.10 or later.</p>
    <code>python3 grip_match.py .{r.draft?' --allow-draft':''} --check kinetic-grip-match.json</code>
    <button onClick={()=>download('grip_match.py',checker,'text/x-python')}><Download/>grip_match.py</button>
   </details>
  </div>
 </>
}

export function GripMatch(props:Props){
 const {identity,data,options,withMedia}=props
 const [result,set]=useState<GripComparison>(),[error,fail]=useState('')
 useEffect(()=>{
  const job=new AbortController()
  set(undefined);fail('')
  compareGrips(data,options,withMedia,job.signal).then(r=>{if(!job.signal.aborted)set(r)})
   .catch(e=>{if(!job.signal.aborted)fail(e instanceof Error?e.message:'Unable to compare these grips.')})
  return ()=>job.abort()
 },[identity])
 return <section className="gm" aria-label="Grip comparison">
  <div className="gm-flex gm-head">
   <button onClick={props.back} className="gm-back"><ArrowLeft/>Back to split</button>
   {result&&<span data-draft={result.report.draft}>{result.report.draft?'Draft':'Confirmed only'} · {result.report.manifestSha256.slice(0,10)}</span>}
  </div>
  {error?<p role="alert">{error}</p>:result?<Comparison {...props} result={result}/>:<p role="status">Comparing measured paths…</p>}
 </section>
}
