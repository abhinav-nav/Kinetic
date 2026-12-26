import React,{lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react'
import {ArrowUpRight,ArrowUpFromLine,Box,ChartNoAxesCombined,Check,ChevronLeft,ChevronRight,ChevronsUpDown,CircleAlert,Download,FileUp,Flag,Info,MessageSquare,Pause,Play,RotateCcw,SkipBack,SkipForward,X} from 'lucide-react'
import {trajectoryLimits,type TrajectoryEpisode as Episode} from './trajectoryAudit.ts'
import {dataset,decide,issueRow,names,reviewFile,scale,series,type Dataset,type Decision} from './desk.ts'
import {download} from './archive.ts'
import './desk.css'

const Arm=lazy(()=>import('./Arm.tsx').catch(()=>({default:({fallback}:{fallback:React.ReactNode})=><>{fallback}</>})))
const id=(n:number)=>String(n).padStart(2,'0')
const fmt=(v:number|null|undefined)=>v==null?'—':Math.abs(v)>99999?v.toExponential(2):v.toFixed(3)
const fileTypes='.jsonl,.ndjson,.csv,.mov,.webm,.m4v,.mp4,video/*'
type Props={cache:React.MutableRefObject<Dataset|undefined>,go:(file:File|undefined,kind:'Capture'|'Trajectories')=>void}

function Spark({ep}:{ep:Episode}){
 const path=useMemo(()=>series(ep,ep.issues.find(i=>i.axis!=null)?.axis??0),[ep])
 return <svg className="dk-spark" aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none"><path d={path.a} fill="none" stroke="currentColor" strokeWidth="1.3" vectorEffect="non-scaling-stroke"/></svg>
}

type PlotProps={ep:Episode,row:number,axis:number,seek:(n:number)=>void}
function Plot({ep,row,axis,seek}:PlotProps){
 const {fraction,nearest}=useMemo(()=>scale(ep),[ep])
 const t=useMemo(()=>series(ep,axis),[ep,axis])
 const percent=100*fraction(row)
 function drag(e:React.PointerEvent<HTMLDivElement>){
  const rect=e.currentTarget.getBoundingClientRect()
  seek(nearest((e.clientX-rect.left)/rect.width))
 }
 return <div className="dk-chart" aria-label={'Axis '+axis+' trajectory'}>
  <div className="dk-grid" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag(e)}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))drag(e)}}>
   <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
    <path d={t.a} stroke="#151919" vectorEffect="non-scaling-stroke"/>
    <path d={t.s} stroke="#2476cb" vectorEffect="non-scaling-stroke"/>
   </svg>
   <div className="dk-probe" style={{left:percent+'%'}}>
    {t.values[row].map((v,i)=>v!==null&&<i key={i} style={{top:t.y(v)+'%'}}/>)}
   </div>
  </div>
 </div>
}

function Channels({ep,row,axis,seek,select}:PlotProps&{select:(n:number)=>void}){
 const total=Math.max(ep.actionWidth,ep.stateWidth??0,1)
 const r=ep.samples[row]
 return <div className="dk-channels">
  <div><b>Channel</b><span>Action</span><span>State</span><span>Signal</span></div>
  {Array.from({length:total},(_,i)=><div key={i} className={axis===i?'active-channel':''}>
   <button onClick={()=>select(i)} aria-pressed={i===axis}>Axis {i}</button>
   <span>{fmt(r.action[i])}</span><span>{fmt(r.state?.[i])}</span>
   {i<5||i===axis?<Plot {...{ep,row,seek,axis:i}}/>:<button onClick={()=>select(i)}>Show trace</button>}
  </div>)}
 </div>
}

function EpisodePlayer({ep,example,reportDecision,reviewed,note,annotate,undo,canUndo}:{
 ep:Episode,example:boolean,reportDecision:(d:Decision|undefined)=>void,reviewed?:Decision,note:string,
 annotate:(text:string)=>void,undo:()=>void,canUndo:boolean
}){
 const [issueIndex,inspect]=useState(0),issue=ep.issues[issueIndex]
 const [row,setRow]=useState(()=>issueRow(ep,issue)),[playing,play]=useState(false)
 const [axis,select]=useState(issue?.axis??0)
 const [source,setSource]=useState<'action'|'state'>('action')
 const [mode,show]=useState<'arm'|'signals'>(example?'arm':'signals')
 const [notes,write]=useState(!!note),[info,describe]=useState(false)
 const [speed,rate]=useState(1)
 const samples=ep.samples,r=samples[row],last=samples.length-1
 const {fraction,indexed}=useMemo(()=>scale(ep),[ep])
 const compatible=(source==='action'?ep.actionWidth:ep.stateWidth??0)>=3
 const detail=issue?.kind==='missing_frames'?issueRow(ep,issue)-1:issueRow(ep,issue)
 const start=Math.max(0,detail)
 const end=issue?Math.max(start,samples.findIndex((s,i)=>i>=start&&s.time===issue.endSec)):start
 function seek(n:number){play(false);setRow(Math.max(0,Math.min(last,n)))}
 function toggle(){if(!playing&&row===last)setRow(0);play(!playing)}
 function focus(i:number){
  const v=ep.issues[i]
  inspect(i);seek(issueRow(ep,v))
  if(v.axis!=null)select(v.axis)
  if(v.source)setSource(v.source)
 }
 useEffect(()=>{
  if(!playing)return
  if(row===last){play(false);return}
  const dt=samples[row+1].time-r.time
  const handle=setTimeout(()=>setRow(row+1),Math.min(1500,Math.max(16,dt>0?dt*1000/speed:100)))
  return ()=>clearTimeout(handle)
 },[row,speed,playing,last,samples,r.time])
 useEffect(()=>{
  function key(e:KeyboardEvent){
   if(e.metaKey||e.altKey||e.ctrlKey||e.defaultPrevented||(e.target instanceof Element&&e.target.closest('input,textarea,select,button,a,summary,canvas,[contenteditable]')))return
   if(e.code==='Space'){e.preventDefault();toggle()}
   if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();seek(row+(e.key==='ArrowLeft'?-1:1))}
  }
  function pause(){if(document.hidden)play(false)}
  document.addEventListener('keydown',key);document.addEventListener('visibilitychange',pause)
  return ()=>{document.removeEventListener('keydown',key);document.removeEventListener('visibilitychange',pause)}
 })
 const channels=<Channels {...{ep,row,axis,seek,select}}/>
 const hold=ep.status==='hold'
 const maxAxis=Math.max(ep.actionWidth,ep.stateWidth??0,axis+1)
 return <>
  <div className="dk-review">
   <div className="dk-stage">
    <div className="dk-camera">
     <div className="dk-view">
      <button aria-pressed={mode==='arm'} disabled={!compatible} title={compatible?'Fixed reach model. Three joint offsets in radians':'Needs at least three channels'} onClick={()=>{if(!example)describe(true);show('arm')}}><Box/>3D view</button>
      <button aria-pressed={mode==='signals'} onClick={()=>{show('signals');describe(false)}}><ChartNoAxesCombined/>Signals</button>
     </div>
     <div className="dk-select">
      <select aria-label="Pose source" value={source} onChange={e=>{
       const s=e.target.value==='action'?'action':'state'
       if((s==='action'?ep.actionWidth:ep.stateWidth??0)<3)show('signals')
       setSource(s)
      }}><option value="action">Action</option><option value="state" disabled={!ep.stateWidth}>State</option></select>
      <button title="Model details" aria-label="Model details" aria-expanded={info} onClick={()=>describe(!info)}><Info/></button>
     </div>
    </div>
    {mode==='signals'?channels:<Suspense fallback={<div className="dk-loading">Preparing 3D view…</div>}>
      <Arm episode={ep} index={row} source={source} fallback={channels}/>
    </Suspense>}
    {mode==='arm'&&<div className="dk-stamp"><i/> Simulated path</div>}
    {info&&<div className="dk-help"><button onClick={()=>describe(false)} aria-label="Close model details"><X/></button>
     <strong>Reach model</strong><p>This illustrative arm uses the first three channels as joint offsets in radians. It assumes a fixed base and a vertical tool. Use Signals for other robots or units.</p>
     <p>Drag to orbit. Playback follows the log clock, limiting long gaps to 1.5 seconds. Missing samples remain blank.</p>
    </div>}
   </div>
   <div className="dk-transport">
    <div className="dk-row">
     <button className="dk-play" aria-label={playing?'Pause episode':'Play episode'} onClick={toggle} disabled={!last}>{playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}</button>
     <button aria-label="Previous sample" disabled={!row} onClick={()=>seek(row-1)}><SkipBack/></button>
     <button aria-label="Next sample" disabled={row===last} onClick={()=>seek(row+1)}><SkipForward/></button>
     <span>{fmt(r.time-samples[0].time)} s</span>
    </div>
    <div className="dk-row">
     <small>Frame {r.frame} {indexed&&<span> / {ep.lastFrame}</span>}</small>
     <select value={speed} aria-label="Playback speed" onChange={e=>rate(+e.target.value)}>{[.25,.5,1,2].map(n=><option key={n} value={n}>{n}×</option>)}</select>
    </div>
   </div>
   <div className="dk-traces">
    <div className="dk-line">
     <select aria-label="Axis" value={axis} onChange={e=>select(+e.target.value)}>{Array.from({length:maxAxis},(_,i)=><option key={i} value={i}>Axis {i}</option>)}</select>
     <span><i/>Action <b>{fmt(r.action[axis])}</b></span>
     {ep.stateWidth!==null&&<span><i/>State <b>{fmt(r.state?.[axis])}</b></span>}
    </div>
    <div className="dk-timeline">
     {issue&&<div className="dk-zone" style={{left:fraction(start)*100+'%',width:(fraction(end)-fraction(start))*100+'%'}}/>}
     <Plot {...{ep,row,axis,seek}}/>
     <input aria-label="Episode playhead" aria-valuetext={'Frame '+r.frame} type="range" min={0} max={last} value={row}
      onChange={ev=>seek(+ev.target.value)}/>
     <div className="dk-scale">{[0,.25,.5,.75,1].map(f=><span key={f}>{Math.round((indexed?ep.firstFrame:0)+f*(indexed?ep.lastFrame-ep.firstFrame:last))}</span>)}</div>
    </div>
   </div>
  </div>
  <div className="dk-checks">
   <div className="dk-line dk-inspector">
    <h3>{issue?'Findings':'Review'} {issue&&<span>{issueIndex+1} / {ep.issues.length}</span>}</h3>
    {ep.issues.length>1&&<div className="dk-row">
     <button aria-label="Previous finding" onClick={()=>focus((issueIndex+ep.issues.length-1)%ep.issues.length)}><ChevronLeft/></button>
     <button aria-label="Next finding" onClick={()=>focus((issueIndex+1)%ep.issues.length)}><ChevronRight/></button>
    </div>}
   </div>
   {issue?<button className="dk-issue" onClick={()=>focus(issueIndex)}>
    <span><CircleAlert/>{names[issue.kind]}</span><small>F{issue.startFrame}{issue.endFrame!==issue.startFrame?'–'+issue.endFrame:''}</small>
    <span>{issue.message}</span>
   </button>:<p className="dk-clean"><Check/>No data issues detected. Verify the motion before keeping it.</p>}
   <div className="dk-note">
    <button onClick={()=>write(!notes)} aria-expanded={notes}><MessageSquare/>{notes?'Hide note':note?'View note':'Add note'}</button>
    {canUndo&&<button onClick={undo}><RotateCcw/>Undo</button>}
   </div>
   {notes&&<textarea placeholder="Why keep or exclude this episode?" aria-label="Review note" maxLength={600} value={note} onChange={e=>annotate(e.target.value)}/>}
   {reviewed?<button className="dk-reopen" onClick={()=>reportDecision(undefined)}>{reviewed==='keep'?'Kept':'Excluded'} · Reopen episode</button>:
    <div className="dk-decide">
     <button onClick={()=>reportDecision('exclude')}><X/>Exclude</button>
     <button onClick={()=>reportDecision('keep')} title={hold?'Held for a data integrity issue':undefined} disabled={hold}><Check/>Keep</button>
    </div>}
  </div>
 </>
}

export function Overview({cache,go}:Props){
 const [data,set]=useState(()=>cache.current??dataset())
 const [replace,ask]=useState<Dataset>()
 const [revision,bump]=useState(0)
 const [undo,remember]=useState<{index:number,prior?:Decision}>()
 const [error,fail]=useState(''),[drag,hover]=useState(false),[busy,loading]=useState(false)
 const [status,say]=useState(''),[filter,choose]=useState('all')
 const input=useRef<HTMLInputElement>(null),token=useRef(0),list=useRef<HTMLDivElement>(null)
 const {episode,report,checks}=data
 const ep=report.episodes[episode],idx=ep.episodeIndex,review=checks[idx]
 const done=report.episodes.filter(e=>checks[e.episodeIndex]?.decision).length
 function update(next:Dataset){cache.current=next;set(next)}
 function open(next:Dataset,force=false){
  if(!force&&Object.values(checks).some(c=>c.decision||c.note?.trim())){ask(next);return}
  update(next);bump(n=>n+1);ask(undefined);choose('all');remember(undefined);say('');fail('')
 }
 function change(index:number){update({...data,episode:index})}
 function decision(d:Decision|undefined){
  const changed=decide(data,d)
  remember({index:episode,prior:review?.decision})
  update(changed);choose('all')
  say('Episode '+id(idx)+(d==='exclude'?' excluded':d==='keep'?' kept':' reopened'))
 }
 function revert(){
  if(!undo)return
  const n=report.episodes[undo.index].episodeIndex
  update({...data,episode:undo.index,checks:{...checks,[n]:{...checks[n],decision:undo.prior}}})
  choose('all');remember(undefined);say('Decision undone')
 }
 useEffect(()=>{
  const panel=list.current,btn=panel?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if(!btn||!panel)return
  const a=panel.getBoundingClientRect(),b=btn.getBoundingClientRect()
  if(b.bottom>a.bottom)panel.scrollTop+=b.bottom-a.bottom
  if(b.top<a.top)panel.scrollTop+=b.top-a.top
  if(b.left<a.left)panel.scrollLeft+=b.left-a.left
  if(b.right>a.right)panel.scrollLeft+=b.right-a.right
 },[episode,filter])
 useEffect(()=>()=>{token.current++},[])
 async function inspect(files:FileList|null){
  if(!files?.length||busy||replace)return
  fail('');say('')
  if(files.length!==1){fail('Choose one file. Use Capture → Batch videos for multiple recordings.');return}
  const file=files[0]
  if(!file.size){fail('That file is empty. Choose a recording or a robot action log.');return}
  if(file.type.startsWith('video/')||/\.(webm|mp4|mov|m4v)$/i.test(file.name)){go(file,'Capture');return}
  if(!/\.(jsonl|ndjson|csv)$/i.test(file.name)){fail('Choose a JSONL or CSV log, or a video in MP4, MOV or WebM format.');return}
  if(file.size>trajectoryLimits.maxBytes){fail('File exceeds 8 MiB. Split it between episodes.');return}
  const ticket=++token.current
  loading(true)
  try{
   const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
   if(ticket===token.current)open(dataset(text,file))
  }catch(e){if(ticket===token.current)fail((e instanceof TypeError?'Choose a UTF-8 log.':e instanceof Error?e.message:'Could not read this file.')+' The current dataset is unchanged.')}
  finally{if(ticket===token.current)loading(false)}
 }
 const visible=report.episodes.map((v,n)=>({v,n})).filter(({v})=>filter==='all'||(filter==='pending'?!checks[v.episodeIndex]?.decision:v.status===filter))
 function advanced(){
  if(data.file)go(data.file,'Trajectories')
  else go(undefined,'Trajectories')
 }
 return <div className="dk" onDragOver={e=>{e.preventDefault();hover(true)}} onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))hover(false)}}
  onDrop={e=>{e.preventDefault();hover(false);void inspect(e.dataTransfer.files)}}>
  <div className="dk-heading">
   <div className="dk-name">
    <div className="dk-bread">Datasets <ChevronRight/> {data.file?'Local import':'Example dataset'}</div>
    <div className="dk-line"><h1 title={data.name}>{data.name}</h1>{report.synthetic&&<span className="dk-tag">Synthetic</span>}</div>
   </div>
   <div className="dk-tools">
    <input type="file" hidden ref={input} aria-label="Station input" accept={fileTypes} onChange={e=>{void inspect(e.target.files);e.target.value=''}}/>
    <button disabled={busy||!!replace} onClick={()=>input.current?.click()}><ArrowUpFromLine/>{busy?'Opening…':'Import'}</button>
    <button onClick={()=>{download('kinetic-'+(report.synthetic?'synthetic-':'')+'decisions.json',JSON.stringify(reviewFile(data),null,2));say('JSON export requested')}}><Download/>Export review</button>
   </div>
  </div>
  {error&&<div className="dk-warn" role="alert">{error}<button aria-label="Dismiss" onClick={()=>fail('')}><X/></button></div>}
  {replace&&<div className="dk-warn" role="alert">Replace this dataset? Export your current review first to keep its notes and decisions.
   <button onClick={()=>ask(undefined)}>Cancel</button>
   <button onClick={()=>open(replace,true)}>Replace dataset</button>
  </div>}
  <div className="dk-layout" inert={!!replace||busy}>
   <div className="dk-episodes">
    <div className="dk-line dk-ep-head"><h3>Episodes <span>{report.episodeCount}</span></h3>
     <label><select aria-label="Filter episodes" value={filter} onChange={e=>choose(e.target.value)}>
      <option value="all">All</option><option value="pending">Pending</option><option value="hold">Hold</option><option value="inspect">Inspect</option><option value="clean">Clean</option>
     </select><ChevronsUpDown/></label>
    </div>
    <div className="dk-choices" ref={list}>
     {visible.map(({v,n})=>{
      const reviewed=checks[v.episodeIndex]?.decision
      return <button key={v.episodeIndex} className="dk-episode" aria-pressed={n===episode} onClick={()=>change(n)}>
       <span>Episode {id(v.episodeIndex)}</span><Spark ep={v}/>
       <span data-kind={reviewed??v.status}>{reviewed?reviewed==='keep'?'Kept':'Excluded':v.status==='clean'?'Clean':v.status==='hold'?'Hold':'Inspect'}</span>
      </button>
     })}
     {!visible.length&&<button className="dk-no-match" onClick={()=>choose('all')}>No matches · Show all episodes</button>}
    </div>
    <div className="dk-meter"><progress aria-label="Reviewed episodes" value={done} max={report.episodeCount}/>{done===report.episodeCount?'Review complete':done+' / '+report.episodeCount+' reviewed'}</div>
   </div>
   <EpisodePlayer key={revision+':'+idx} ep={ep} example={!data.file} reviewed={review?.decision} reportDecision={decision} canUndo={!!undo} undo={revert}
    note={review?.note??''} annotate={note=>update({...data,checks:{...checks,[idx]:{...review,note}}})}/>
  </div>
  <div className="dk-bottom">
   <div><b>Episode {id(idx)}</b> · {ep.frameCount} samples · {ep.fps?Number(ep.fps.toPrecision(4))+' Hz':'Unknown cadence'}</div>
   <span role="status">{status}</span>
   <button onClick={advanced}>Detailed audit <ArrowUpRight/></button>
  </div>
  <div className="dk-more"><FileUp/>Drop CSV, JSONL or video anywhere here. Reviews stay in memory until you replace the data or reload.
    {data.file&&<button onClick={()=>open(dataset())}>Return to example</button>}
  </div>
  {drag&&<div className="dk-drop"><FileUp/>Drop one robot log or video</div>}
 </div>
}
