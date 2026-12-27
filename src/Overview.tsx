import {cameraRoles,robotChannels} from './recordingLayout.ts'
import React,{lazy,Suspense,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ArrowUp,ArrowUpRight,ArrowUpFromLine,Maximize2,Minimize2,Box,ChartNoAxesCombined,Check,ChevronLeft,ChevronRight,ChevronsUpDown,CircleAlert,Download,FileUp,Flag,Info,MessageSquare,PanelsTopLeft,Pause,Play,RotateCcw,SkipBack,SkipForward,X} from 'lucide-react'
import {trajectoryLimits,type TrajectoryEpisode as Episode} from './trajectoryAudit.ts'
import {dataset,localLog,decide,issueRow,names,reviewFile,scale,series,type Dataset,type Decision} from './desk.ts'
import {collections,sourceURL,loadField,importFolder,type Key,type Field,type Clip,type FieldResult} from './field.ts'
import {LocalOrigin} from './LocalOrigin.tsx'
import {fromField,command,PreparedReviewError,restoreReview,queue,reviewed as isReviewed} from './desk.ts'
import {gripTiming,type Timing} from './gripTiming.ts'
import {TravelPanel} from './TravelPanel.tsx'
import {PairedRecording,viewName} from './PairedRecording.tsx'
import {Recording,type Excerpt} from './Recording.tsx'
import {ForecastEvidence,forecastFor,type ForecastCase} from './Forecast.tsx'
import {FlagEditor,FlagPreview} from './FlagEditor.tsx'
import {exportFlags,flagReasons,isFlagFile,previewFlags,recoveryLink,linkedHold,type RecoveryLink,type LabelFlag} from './labelFlags.ts'
import {SnapshotDialog} from './SnapshotDialog.tsx'
import {hasSnapshot} from './snapshot.ts'
import {LabelerHelp} from './LabelerHelp.tsx'
import {LabelPanel} from './LabelPanel.tsx'
import {canUse,omittedTargets,returnConflict,type Label} from './semantic.ts'
import {readTabReview,saveTabReview} from './reviewSession.ts'
import {MiningPanel} from './MiningPanel.tsx'
import {ProjectSave} from './ProjectSave.tsx'
import {loadProject,projectError,projectLink} from './projects.ts'
import {Training} from './Training.tsx'
import type {Visit} from './SplitReviews.tsx'
import {CompareReviews} from './CompareReviews.tsx'
import {EpisodeFinder} from './EpisodeFinder.tsx'
import {counts,isWorkFilter,labelPin,repeatPin,reviewWork,stageFilter} from './reviewQueue.ts'
import {download} from './archive.ts'
import './desk.css'
import './reviewLayout.css'

const Arm=lazy(()=>import('./Arm.tsx').catch(()=>({default:({fallback}:{fallback:React.ReactNode})=><>{fallback}</>})))
const id=(n:number)=>String(n).padStart(2,'0')
const fmt=(v:number|null|undefined)=>v==null?'—':Math.abs(v)>99999?v.toExponential(2):v.toFixed(3)
const browserOnly=import.meta.env.MODE==='web'||['import','project','projects'].includes(new URLSearchParams(location.search).get('station')??'')
const fileTypes=browserOnly?'.json,.jsonl,.ndjson,.csv':'.json,.jsonl,.ndjson,.csv,.mov,.webm,.m4v,.mp4,video/*'
type Props={cache:React.MutableRefObject<Dataset|undefined>,onReviewSaved?:(data:Dataset)=>void,go:(file:File|undefined,kind:'Capture'|'Trajectories')=>void}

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
   <span>{fmt(command(ep,row,i))}</span><span>{fmt(r.state?.[i])}</span>
   {i<5||i===axis?<Plot {...{ep,row,seek,axis:i}}/>:<button onClick={()=>select(i)}>Show trace</button>}
  </div>)}
 </div>
}

function FolderCheck({result}:{result:NonNullable<Field['inspection']>}){
 if('reason' in result)return <details className="dk-folder-check">
  <summary>Motion audit only · Why are training labels unavailable?</summary>
  <p>{result.reason}</p>
  <p>You can still review the recordings and export the original task data. No files were sent.</p>
 </details>
 const s=result.summary
 return <details className="dk-folder-check">
  <summary>{browserOnly?'Motion audit available · Add Sarvam labels':'Ready for label mining'} · {s.wristCrops} wrist {s.wristCrops===1?'frame':'frames'}{s.pairedCuts?' · '+s.pairedCuts+(s.pairedCuts===1?' recording cut':' recording cuts'):''}</summary>
  <p>{s.verifiedClips} verified camera clips · Wrist view {s.wrist}{s.external?' · External view '+s.external:''} · Gripper action {s.gripperAction}, state {s.gripperState} (zero-based).</p>
  {!!s.episodesWithoutGrip&&<p>Episodes without a complete grip · {s.episodesWithoutGrip}</p>}
  {import.meta.env.MODE==='web'?<><p>This folder has no kinetic-labels.json. Inspect evidence to attach a label file or match a reference recording.</p>
   <b>Generate labels with Sarvam</b> · {s.wristCrops+2*(s.pairedCuts+s.continuousComparisons)} selected images
   <LabelerHelp/></>:document.documentElement.dataset.edition==='review'?<p>Inspect evidence to load a label file or match a reference recording.</p>:<><p>No kinetic-labels.json found. Check the camera framing before mining. Choose Inspect evidence to check each crop, use cached results or start a station job. You can also use the offline commands below.</p>
  <code>npm run mine -- --folder "/path/to/prepared" --check</code>
  <code>npm run mine -- --folder "/path/to/prepared"</code>
  <p>These commands run offline. For new recordings, see docs/mining.md before sending any crops. Export your review before reopening the labelled folder.</p></>}
 </details>
}

type Pin={frame:number,camera:number,axis?:number}
function EpisodePlayer({ep,paired,pair,focusOn,timing,label,queueOpen,forecast,initialPin,blocker,dependent,related,accepted,flag,example,field,clip,sibling,onSibling,reportDecision,reviewed,note,annotate,undo,canUndo}:{
 ep:Episode,focusOn:boolean,paired:boolean,pair:(on:boolean)=>void,timing?:{data:FieldResult,audit:Timing},label?:Label,queueOpen:boolean,forecast?:ForecastCase,initialPin?:Pin,blocker?:LabelFlag,dependent?:RecoveryLink,related:(n:number,pin?:Pin)=>void,accepted?:string,example:boolean,field?:Field,clip?:Clip,sibling?:Clip,onSibling:()=>void,reportDecision:(d:Decision|undefined,accept?:boolean,flag?:LabelFlag)=>void,flag?:LabelFlag,reviewed?:Decision,note:string,
 annotate:(text:string)=>void,undo:()=>void,canUndo:boolean
}){
 const [issueIndex,inspect]=useState(0),issue=ep.issues[issueIndex]
 const [row,setRow]=useState(()=>initialPin?.frame??forecast?.anchor??(label&&flag?.frame)??label?.events[0]?.frame??issueRow(ep,issue)),[playing,setPlaying]=useState(false)
 const [excerpt,limit]=useState<Excerpt>()
 const play=useCallback((next:boolean)=>{limit(undefined);setPlaying(next)},[])
 useEffect(()=>{if(queueOpen)play(false)},[queueOpen,play])
 const views=label&&field?cameraRoles(field.pack):undefined
 function preview(i:number){
  const ev=label?.events[i]
  if(!ev||!field)return
  const fps=field.pack.fps
  const from=Math.max(0,ev.close-Math.round(.4*fps))
  const through=Math.min(ep.frameCount-1,ev.open+Math.round(.6*fps))
  watch(views!.external);show('camera');setRow(from);limit({from,through,index:i});setPlaying(true)
 }
 function displayAxis(v:typeof issue){return v?.source==='action'&&ep.actionByState&&v.axis!=null?Math.max(0,ep.actionByState.indexOf(v.axis)):v?.axis??0}
 const [axis,select]=useState(()=>initialPin?.axis??forecast?.axis??(label&&field?robotChannels(field.pack).gripperState:displayAxis(issue)))
 const [camera,watch]=useState(initialPin?.camera??forecast?.view??(label&&flag?.camera)??(label?.events.length&&views?views.wrist:0))
 const cam=clip?.cameras[camera]
 const repeats=useMemo(()=>clip?.cameras.flatMap((c,k)=>c.repeats.map(n=>({n,k}))).sort((a,b)=>a.n-b.n)??[],[clip])
 function chooseCamera(k:number){play(false);watch(k);show('camera')}
 function nextRepeat(){
  const next=repeats.find(x=>x.n>row)??repeats[0]
  chooseCamera(next.k);seek(next.n)
 }
 function inspectGrip(id:number,n:number,other?:number,channel?:number){
  if(!timing)return
  const {gripperState,wrist}=timing.audit
  const selected=other??wrist,trace=channel??gripperState
  if(other!==undefined)pair(true)
  if(id!==ep.episodeIndex)related(id,{frame:n,camera:selected,axis:trace})
  else{select(trace);chooseCamera(selected);seek(n)}
  requestAnimationFrame(()=>document.querySelector('.dk-stage')?.scrollIntoView({block:'nearest'}))
 }
 function jumpToForecast(n:number){
  if(!forecast)return
  select(forecast.axis);chooseCamera(forecast.view);seek(n)
 }
 function replayForecast(){
  if(!forecast)return
  if(excerpt&&excerpt.index===undefined){play(false);return}
  const from=Math.max(0,forecast.anchor-12),through=Math.min(last,forecast.target+12)
  jumpToForecast(from);limit({from,through});setPlaying(true)
 }
 const [source,setSource]=useState<'action'|'state'>('action')
 const [mode,show]=useState<'arm'|'signals'|'camera'>(field?'camera':example?'arm':'signals')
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
  if(v.axis!=null)select(displayAxis(v))
  if(v.source)setSource(v.source)
 }
 useEffect(()=>{
  if(!playing||mode==='camera')return
  if(row===last){play(false);return}
  const dt=samples[row+1].time-r.time
  const handle=setTimeout(()=>setRow(row+1),Math.min(1500,Math.max(16,dt>0?dt*1000/speed:100)))
  return ()=>clearTimeout(handle)
 },[row,speed,playing,last,samples,r.time,mode])
 useEffect(()=>{
  function key(e:KeyboardEvent){
   if(e.metaKey||e.altKey||e.ctrlKey||e.defaultPrevented||focusOn&&e.shiftKey||(e.target instanceof Element&&e.target.closest('input,textarea,select,button,a,summary,dialog,canvas,[contenteditable]')))return
   if(e.code==='Space'){e.preventDefault();toggle()}
   if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();seek(row+(e.key==='ArrowLeft'?-1:1))}
  }
  function pause(){if(document.hidden)play(false)}
  document.addEventListener('keydown',key);document.addEventListener('visibilitychange',pause)
  return ()=>{document.removeEventListener('keydown',key);document.removeEventListener('visibilitychange',pause)}
 })
 const canPair=clip?.cameras.length===2
 const showPair=mode==='camera'&&canPair&&paired
 function togglePair(){
  play(false);show('camera');pair(!showPair)
  if(!showPair&&window.matchMedia('(max-width:720px)').matches){
   requestAnimationFrame(()=>document.querySelector('.pc-stage')?.scrollIntoView({block:'start'}))
  }
 }
 const channels=<Channels {...{ep,row,axis,seek,select}}/>
 const hold=ep.status==='hold'
 const maxAxis=Math.max(ep.actionWidth,ep.stateWidth??0,axis+1)
 const viewer=useRef<HTMLDivElement>(null),tracePanel=useRef<HTMLDivElement>(null)
 function jump(toTrace:boolean){
  const panel=toTrace?tracePanel.current:viewer.current
  const control=panel?.querySelector<HTMLElement>(toTrace?'select':'.rf-chart')
  control?.focus({preventScroll:true})
  panel?.scrollIntoView({block:toTrace?'center':'start'})
 }
 const playhead=<input aria-label="Episode playhead" aria-valuetext={'Frame '+r.frame} type="range" min={0} max={last} value={row}
      onChange={ev=>seek(+ev.target.value)}/>
 const traces=(
   <div ref={tracePanel} className="dk-traces">
    <div className="dk-line">
     <select aria-label="Axis" value={axis} onChange={e=>select(+e.target.value)}>{Array.from({length:maxAxis},(_,i)=><option key={i} value={i}>{field?.pack.states[i]?.replace('.pos','').replace('robot_','')??'Axis '+i}</option>)}</select>
     <span><i/>Action <b>{fmt(command(ep,row,axis))}</b></span>
     {ep.stateWidth!==null&&<span><i/>State <b>{fmt(r.state?.[axis])}</b></span>}
     {timing&&<TravelPanel {...timing} episode={ep.episodeIndex} row={row} stop={()=>play(false)} go={inspectGrip}/>}
    </div>
    <div className="dk-timeline">
     {!label&&issue&&<div className="dk-zone" style={{left:fraction(start)*100+'%',width:(fraction(end)-fraction(start))*100+'%'}}/>}
     {label?.events.map(e=><div key={e.frame} className="dk-zone ml-interval" style={{left:fraction(e.close)*100+'%',width:(fraction(e.open)-fraction(e.close))*100+'%'}}/>)}
     {forecast&&axis===forecast.axis&&<div className="dk-zone fc-zone" style={{left:fraction(forecast.anchor)*100+'%',width:(fraction(forecast.target)-fraction(forecast.anchor))*100+'%'}}/>}
     <Plot {...{ep,row,axis,seek}}/>
     {flag&&<i className="ml-flag-mark" style={{left:fraction(flag.frame)*100+'%'}}/>}
     {!field&&playhead}
     <div className="dk-scale">{[0,.25,.5,.75,1].map(f=><span key={f}>{Math.round((indexed?ep.firstFrame:0)+f*(indexed?ep.lastFrame-ep.firstFrame:last))}</span>)}</div>
    </div>
    {field&&<button className="rf-back" onClick={()=>jump(false)}><ArrowUp/> Back to episode</button>}
   </div>
 )
 return <>
  <div ref={viewer} className="dk-review">
   <div className={'dk-stage'+(showPair?' pc-stage':'')}>
    <div className="dk-camera">
     <div className="dk-view">
      {field?field.pack.cameras.map((name,i)=><button key={i} aria-pressed={mode==='camera'&&camera===i} onClick={()=>chooseCamera(i)}>{viewName(name)}</button>):<button aria-pressed={mode==='arm'} disabled={!compatible} title={compatible?'Fixed reach model. Three joint offsets in radians':'Needs at least three channels'} onClick={()=>{if(!example)describe(true);show('arm')}}><Box/>3D view</button>}
      {canPair&&<button className="pc-switch" aria-pressed={!!showPair} aria-label="Pair cameras" onClick={togglePair}
       title={showPair?'Show only the selected camera':'Compare both cameras on one timeline'}><PanelsTopLeft/> Pair</button>}
      <button aria-pressed={mode==='signals'} onClick={()=>{play(false);show('signals');describe(false)}}><ChartNoAxesCombined/>Signals</button>
     </div>
     {!field&&<div className="dk-select">
      <select aria-label="Pose source" value={source} onChange={e=>{
       const s=e.target.value==='action'?'action':'state'
       if((s==='action'?ep.actionWidth:ep.stateWidth??0)<3)show('signals')
       setSource(s)
      }}><option value="action">Action</option><option value="state" disabled={!ep.stateWidth}>State</option></select>
      <button title="Model details" aria-label="Model details" aria-expanded={info} onClick={()=>describe(!info)}><Info/></button>
     </div>}
    </div>
    {showPair&&field&&clip?<PairedRecording labels={!!label} {...{field,clip,camera,row,playing,speed,excerpt,setRow,play}}
     choose={chooseCamera} single={k=>{chooseCamera(k);pair(false)}}/>:mode==='camera'&&field&&cam?<Recording key={cam.file} file={cam.file} {...{field,row,last,playing,speed,setRow,play,excerpt}}/>:mode==='signals'?channels:<Suspense fallback={<div className="dk-loading">Preparing 3D view…</div>}>
      <Arm episode={ep} index={row} source={source} fallback={channels}/>
    </Suspense>}
    {excerpt&&!showPair&&<div className="dk-stamp ml-preview" role="status">{excerpt.index===undefined?'Forecast':'Grip '+(excerpt.index+1)} · F{excerpt.from}–{excerpt.through}</div>}
    {mode==='arm'&&<div className="dk-stamp"><i/> Simulated path</div>}
    {info&&<div className="dk-help"><button onClick={()=>describe(false)} aria-label="Close model details"><X/></button>
     <strong>Reach model</strong><p>This illustrative arm uses the first three channels as joint offsets in radians. It assumes a fixed base and a vertical tool. Use Signals for other robots or units.</p>
     <p>Drag to orbit. Playback follows the log clock, limiting long gaps to 1.5 seconds. Missing samples remain blank.</p>
    </div>}
   </div>
   {field&&<div className="dk-timeline rf-scrub">
    <div className="rf-rail" aria-hidden="true">
     <div style={{width:(last?row/last*100:0)+'%'}}/>
     {last>0&&label?.events.map(e=><i key={e.frame} style={{left:e.frame/last*100+'%'}}/>)}
     {last>0&&flag&&<i data-flag style={{left:flag.frame/last*100+'%'}}/>}
    </div>
    {playhead}
   </div>}
   <div className="dk-transport">
    <div className="dk-row">
     <button className="dk-play" aria-label={playing?'Pause episode':'Play episode'} onClick={toggle} disabled={!last}>{playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}</button>
     <button aria-label="Previous sample" disabled={!row} onClick={()=>seek(row-1)}><SkipBack/></button>
     <button aria-label="Next sample" disabled={row===last} onClick={()=>seek(row+1)}><SkipForward/></button>
     <span>{fmt(r.time-samples[0].time)} s</span>
    </div>
    <div className="dk-row">
     {field&&<button className="rf-chart" aria-label="Jump to signal trace" title="Jump to signal trace" onClick={()=>jump(true)}><ChartNoAxesCombined/></button>}
     <small>Frame {r.frame} {indexed&&<span> / {ep.lastFrame}</span>}</small>
     <select value={speed} aria-label="Playback speed" onChange={e=>rate(+e.target.value)}>{[.25,.5,1,2].map(n=><option key={n} value={n}>{n}×</option>)}</select>
    </div>
   </div>
   {forecast&&<ForecastEvidence item={forecast} go={jumpToForecast} play={replayForecast} active={!!excerpt&&excerpt.index===undefined}/>}
   {!field&&traces}
  </div>
  <div className="dk-checks">
   {blocker&&<section className="ml-linked" aria-label="Recovery on hold">
    <strong>Recovery on hold</strong>
    <p>{flagReasons[blocker.reason]} · The earlier grip is disputed. {accepted?'Your confirmation is saved. ':''}This recovery stays out of semantic exports, including drafts.</p>
    <button onClick={()=>related(blocker.episode,{frame:blocker.frame,camera:blocker.camera})}>Open episode {blocker.episode} · {blocker.view} F{blocker.frame} <ChevronRight/></button>
   </section>}
   {label&&field?<LabelPanel field={field} blocker={blocker} flagged={!!flag} label={label} go={related} preview={preview} active={excerpt?.index} stop={()=>play(false)} jump={(n,k)=>{chooseCamera(k);seek(n)}}/>:<>
   <div className="dk-line dk-inspector">
    <h3>{issue?field&&ep.status!=='hold'?'Advisories':'Findings':'Review'} {issue&&<span>{issueIndex+1} / {ep.issues.length}</span>}</h3>
    {ep.issues.length>1&&<div className="dk-row">
     <button aria-label="Previous finding" onClick={()=>focus((issueIndex+ep.issues.length-1)%ep.issues.length)}><ChevronLeft/></button>
     <button aria-label="Next finding" onClick={()=>focus((issueIndex+1)%ep.issues.length)}><ChevronRight/></button>
    </div>}
   </div>
   {issue?<button className="dk-issue" onClick={()=>focus(issueIndex)}>
    <span><CircleAlert/>{names[issue.kind]}</span><small>F{issue.startFrame}{issue.endFrame!==issue.startFrame?'–'+issue.endFrame:''}</small>
    <span>{issue.message}</span>
   </button>:<p className="dk-clean"><Check/>No data issues detected. Verify the motion before keeping it.</p>}
   {!!repeats.length&&<button className="dk-repeat" onClick={nextRepeat} title="Adjacent images have identical decoded pixels in the source. Step back to compare the log.">{repeats.some(x=>x.n===row&&x.k===camera)?'Repeat at F'+row+' · Next pair':repeats.length+' repeated frames · Inspect'}<ChevronRight/></button>}
   </>}
   {label&&timing&&<TravelPanel {...timing} episode={ep.episodeIndex} row={row} stop={()=>play(false)} go={inspectGrip} repeatCue/>}
   {sibling&&!blocker&&<button className="dk-repeat" onClick={onSibling}>Same run · Episode {id(sibling.id)}<ChevronRight/></button>}
   {flag&&<button className="ml-pinned" onClick={()=>{chooseCamera(flag.camera);seek(flag.frame)}}>
    <span><Flag/>{flagReasons[flag.reason]}</span>
    <span>Open {flag.view} F{flag.frame} <ChevronRight/></span>
   </button>}
   {focusOn&&field&&cam&&clip&&<div className="rf-context">
    <b>Recorded task</b>
    <p>{clip.task}</p>
    <div><span>{viewName(field.pack.cameras[camera])} camera</span><strong>Source {cam.first+row}</strong></div>
   </div>}
   <div className="dk-note">
    <button onClick={()=>write(!notes)} aria-expanded={notes}><MessageSquare/>{notes?'Hide note':note?'View note':'Add note'}</button>
    {label&&field&&<FlagEditor {...{field,label,flag,camera,dependent}} frame={r.frame} stop={()=>play(false)}
     save={value=>reportDecision(value?'flag':undefined,false,value)}/>}
    {canUndo&&!focusOn&&<button onClick={undo}><RotateCcw/>Undo</button>}
   </div>
   {notes&&<textarea placeholder="Why keep or exclude this episode?" aria-label="Review note" maxLength={600} value={note} onChange={e=>annotate(e.target.value)}/>}
   {flag?<p className="ml-blocked">Blocked from all splits. {label?'Use Edit flag to review or clear it.':'Open Training labels to edit this flag.'}</p>:reviewed==='keep'&&label&&!accepted&&canUse(label)&&!hold&&!blocker?<div className="dk-decide">
     <button onClick={()=>reportDecision(undefined)}>Reopen</button>
     <button title="The motion is kept. Confirm this instruction separately." onClick={()=>reportDecision('keep',true)}><Check/>Confirm label</button>
    </div>:reviewed?<button className="dk-reopen" onClick={()=>reportDecision(undefined)}>{reviewed==='keep'?accepted?blocker?'Saved confirmation':'Label confirmed':'Kept':'Excluded'} · Reopen episode</button>:
    <div className="dk-decide">
     <button onClick={()=>reportDecision('exclude')}><X/>Exclude</button>
     <button onClick={()=>reportDecision('keep',!!label)} title={hold?'Held for a data integrity issue':blocker?'Review the flagged earlier grip':undefined} disabled={hold||!!blocker||!!label&&!canUse(label)}><Check/>{label?'Confirm label':'Keep'}</button>
    </div>}
  </div>
  {field&&traces}
 </>
}

export function Overview(props:Props){
 const [initial,setInitial]=useState(()=>props.cache.current)
 const [error,fail]=useState(''),[attempt,retry]=useState(0)
 useEffect(()=>{
  if(initial)return
  const params=new URLSearchParams(location.search)
  if(!window.isSecureContext){fail('Open the HTTPS address to verify the recordings.');return}
  if(params.get('station')!=='project'&&params.get('practice')==='1'){setInitial(dataset());return}
  let active=true
  if(params.get('station')==='project'){
   loadProject(params.get('id')??'',params.get('queue'),{motion:params.get('view')==='motion',resume:params.get('resume')==='1'}).then(d=>{if(active)setInitial(d)})
    .catch(e=>{if(active)fail(projectError(e))})
   return ()=>{active=false}
  }
  loadField(params.get('set')==='so101'?'so101':params.get('set')==='d1v1'?'d1v1':'ur5').then(d=>{
   if(active)setInitial(readTabReview(fromField(d,Number(params.get('episode')))))
  }).catch(()=>{if(active)fail('Could not load the robot recordings.')})
  return ()=>{active=false}
 },[attempt,initial])
 return initial?<Desk {...props} initial={initial}/>:error?<div role="alert">{error} <button onClick={()=>{fail('');retry(attempt+1)}}>Retry</button></div>:<p role="status">Checking robot trajectories…</p>
}

function Desk({cache,go,initial,onReviewSaved}:Props&{initial:Dataset}){
 const [data,set]=useState(initial)
 const [receipt,showReceipt]=useState(false)
 const [snapshot,scan]=useState<File[]>()
 const folder=useRef<HTMLInputElement>(null)
 const field=data.field,pack=field?.pack,clip=pack?.episodes[data.episode]
 const [paired,pair]=useState(()=>{
  const q=new URLSearchParams(location.search)
  return !!field?.key&&!field.files&&!initial.project&&clip?.cameras.length===2&&
   q.has('pair')&&q.get('set')===field.key&&q.get('episode')===String(clip?.id)
 })
 const [viewLabels,setView]=useState(()=>{
  const params=new URLSearchParams(location.search)
  if(initial.project)return params.has('queue')?params.get('view')!=='motion'&&!!field?.annotations:initial.project.labels
  return params.has('labels')||!!(browserOnly&&field?.files&&field.annotations)
 })
 const batch=field?.annotations,labels=!!batch&&viewLabels
 const [filter,choose]=useState(()=>{
  const name=new URLSearchParams(location.search).get('queue')??'all'
  if((!field?.key&&!initial.project)||!isWorkFilter(name)&&!['flagged','linked','repeats','subset','returns','recovery','eligible','unresolved','pending','hold','inspect','clean','wrap','idle','paired'].includes(name))return 'all'
  return queue(initial,name,labels).some(item=>item.n===initial.episode)?name:'all'
 })
 // Each episode mounts a fresh player. Consume an explicit camera jump only on arrival.
 const [arrival,arrive]=useState<Pin|undefined>(()=>{
  const params=new URLSearchParams(location.search),number=params.get('grip')
  if(!pack||!field?.key||field.files||params.has('forecast')||params.get('episode')!==String(clip?.id))return
  const exact=params.get('frame')
  if((labels||paired)&&exact&&/^(0|[1-9]\d*)$/.test(exact)&&clip&&Number(exact)<clip.frames){
   const selected=paired?pack.cameras.indexOf(params.get('camera')??''):-1
   return {frame:Number(exact),camera:selected>=0?selected:cameraRoles(pack).wrist}
  }
  if(!labels||!number||!/^[1-9]\d*$/.test(number))return
  const event=batch.labels[data.episode]?.events[Number(number)-1]
  if(event)return {frame:event.frame,camera:cameraRoles(pack).wrist}
 })
 useEffect(()=>{if(arrival)arrive(undefined)},[arrival])
 const [study,resetStudy]=useState(()=>forecastFor(initial,Number(new URLSearchParams(location.search).get('forecast'))))
 const [visit,track]=useState<Visit>()
 const local=visit?.forecast&&visit.checks===data.checks&&visit.target.n===data.episode?visit.forecast:undefined
 const forecast=labels?local??(study&&study.key===field?.key&&study.episode===clip?.id?study:undefined):undefined
 const sibling=clip?.source?pack?.episodes.find(c=>c.source===clip.source&&c.id!==clip.id):undefined
 useEffect(()=>{
  cache.current=data
  const route=new URLSearchParams(location.search).get('station')
  if(data.project){
   history.replaceState(null,'',projectLink(data.project.id)+(filter==='all'?'':'&queue='+filter+'&resume=1'+(!labels?'&view=motion':'')))
   return
  }
  if(route!==''&&route!=='project')return
  if(browserOnly&&(field?.files||data.file)){history.replaceState(null,'','/?station=import');return}
  if(field?.key)history.replaceState(null,'','/?station&set='+field.key+'&episode='+clip!.id+(labels?'&labels':'')+(paired?'&pair':'')+(forecast?.key?'&forecast='+forecast.step:'')+(filter==='all'?'':'&queue='+filter))
  else if(!data.report.synthetic)history.replaceState(null,'','/?station')
 },[cache,data,field,clip,labels,paired,filter,forecast])
 const [replace,ask]=useState<Dataset>()
 const [comparison,compare]=useState<{incoming:Dataset,name:string}>()
 const [incoming,preview]=useState<ReturnType<typeof previewFlags>>()
 const [revision,bump]=useState(0)
 const [focused,setFocused]=useState(false)
 const layout=useRef<HTMLDivElement>(null)
 const leavingFocus=useRef(false)
 const [queueOpen,toggleQueue]=useState(false)
 const [splitOpen,toggleSplit]=useState(false)
 const back=useRef<HTMLButtonElement>(null)
 useEffect(()=>{
  if(!visit)return
  back.current?.focus({preventScroll:true})
  back.current?.closest('section')?.scrollIntoView({block:'start'})
 },[visit])
 const [jump,restart]=useState(0)
 const [undo,remember]=useState<{message:string,index:number,scope?:string,prior?:Decision,accepted?:string,flag?:LabelFlag}>()
 const [error,fail]=useState(''),[drag,hover]=useState(false),[busy,loading]=useState(false)
 const [status,say]=useState(initial.tabSave==='on'?'Restored this tab’s review':'')
 const input=useRef<HTMLInputElement>(null),token=useRef(0),list=useRef<HTMLDivElement>(null)
 const {episode,report,checks}=data
 const timing=useMemo(()=>{
  if(!field)return
  const data={report,field},audit=gripTiming(data)
  if(audit)return {data,audit}
 },[report,field])
 const ep=report.episodes[episode],idx=ep.episodeIndex,review=checks[idx]
 const visible=queue(data,filter,labels)
 const position=visible.findIndex(item=>item.n===episode)
 const canFocus=!!field&&position>=0
 const focusOn=focused&&canFocus
 function shift(step:number){
  const item=visible[position+step]
  if(item)change(item.n)
 }
 // Finish the focus transition in this layout pass. Deferring the scroll
 // can move a different control under a pointer aimed at the scrubber.
 useLayoutEffect(()=>{
  const leaving=leavingFocus.current
  leavingFocus.current=false
  if(!focusOn&&focused)setFocused(false)
  if(document.querySelector('dialog[open]'))return
  const target=focusOn?(visit?back.current?.closest('section'):layout.current):
   leaving?layout.current?.closest('.dk'):null
  target?.scrollIntoView({block:'start',behavior:'instant'})
 },[focused,focusOn,episode,labels,filter,jump,visit])
 function toggleFocus(){
  leavingFocus.current=focusOn
  setFocused(!focusOn)
 }
 useEffect(()=>{
  if(!focusOn)return
  function navigate(e:KeyboardEvent){
   if(e.defaultPrevented||e.metaKey||e.altKey||e.ctrlKey||busy||replace||document.querySelector('dialog[open]'))return
   if(e.target instanceof Element&&e.target.closest('input,textarea,select,dialog,[contenteditable]'))return
   if(e.key==='Escape'){e.preventDefault();toggleFocus();return}
   if(!e.shiftKey||!['ArrowLeft','ArrowRight'].includes(e.key))return
   e.preventDefault()
   if(!e.repeat)shift(e.key==='ArrowLeft'?-1:1)
  }
  document.addEventListener('keydown',navigate)
  return ()=>document.removeEventListener('keydown',navigate)
 })
 const flagged=Object.values(checks).filter(r=>r.decision==='flag').length
 const eligible=labels?queue(data,'eligible',true):[]
 const confirmed=eligible.filter(({v})=>checks[v.episodeIndex]?.accepted).length
 const linked=labels?queue(data,'linked',true):[]
 const dependent=labels&&sibling?recoveryLink(data,pack!.episodes.indexOf(sibling)):undefined
 const total=filter==='pending'?report.episodeCount:visible.length
 const work=useMemo(()=>counts(reviewWork(data,labels)),[data,labels])
 const done=filter==='all'?work.finished:filter==='pending'?total-visible.length:visible.filter(({v})=>isReviewed(checks[v.episodeIndex],labels)).length
 const repeated=useMemo(()=>batch?queue(data,'repeats',true).length:0,[data,batch])
 const hasSubset=batch?.labels.some((l,n)=>omittedTargets(pack!.episodes[n].task,l).length)
 function filterBy(value:string,semantic=labels,first=false){
  const subset=queue(data,value,semantic)
  choose(value)
  if(isWorkFilter(value)||value==='repeats'){resetStudy(undefined);restart(i=>i+1)}
  if(subset.length&&(first||stageFilter(value)||!subset.some(x=>x.n===episode))){
   const target=stageFilter(value)?subset[0]:subset.find(({v})=>!isReviewed(checks[v.episodeIndex],semantic))??subset[0]
   change(target.n)
  }
 }
 function follow(index:number){
  if(index<0)return
  if(!visible.some(x=>x.n===index))choose('all')
  change(index)
 }
 function update(next:Dataset){
  if(next.tabSave==='on'&&next.checks!==data.checks&&!saveTabReview(next,true))next={...next,tabSave:'unavailable'}
  cache.current=next;set(next)
 }
 function toggleTab(on:boolean){
  if(saveTabReview(data,on)){
   update({...data,tabSave:on?'on':undefined})
   say(on?'Review saved in this tab':'Tab copy cleared')
  }else fail('Tab storage unavailable. Export your review before closing. A previous copy may remain.')
 }
 function open(next:Dataset,force=false){
  const hasDecisions=Object.values(checks).some(c=>c.decision||c.note?.trim())
  const replacingEdits=data.project?data.project.saved!==checks||next.report===report&&hasDecisions:hasDecisions
  if(!force&&(replacingEdits||data.pendingLabels?.needsFile&&next.report!==report)){ask(next);return}
  if(next.report!==report)pair(false)
  setFocused(false)
  if(next.report!==report&&next.field?.files&&next.field.annotations)setView(true)
  track(undefined);toggleSplit(false);resetStudy(undefined);update(next);bump(n=>n+1);ask(undefined);choose('all');remember(undefined);say('');fail('')
 }
 function change(index:number){update({...data,episode:index})}
 function decision(d:Decision|undefined,accept=false,flag?:LabelFlag){
  const result=decide(data,d,accept,filter,labels,flag)
  // A directed review stays on the evidence so the reviewer can undo,
  // add notes or return to the plan without landing on an unrelated clip.
  const changed=visit?.target.n===episode&&filter==='all'&&(labels||visit.start||visit.check||visit.overlap)?{...result,episode}:result
  update(changed)
  const remaining=queue(changed,filter,labels)
  if(!remaining.some(({n})=>n===changed.episode))choose('all')
  const message='Episode '+id(idx)+(d==='flag'?' flagged':d==='exclude'?' excluded':d==='keep'?accept?' label confirmed':' kept':' reopened')
  const confirmation=message+(filter==='ready'&&!remaining.length?' · Ready queue cleared':'')
  remember({message:confirmation,index:episode,scope:isWorkFilter(filter)?filter:undefined,prior:review?.decision,accepted:review?.accepted,flag:review?.flag})
  say(confirmation)
 }
 function revert(){
  if(!undo)return
  const n=report.episodes[undo.index].episodeIndex
  const restored={...data,episode:undo.index,checks:{...checks,[n]:{...checks[n],decision:undo.prior,accepted:undo.accepted,flag:undo.flag}}}
  update(restored)
  const scope=undo.scope??filter
  choose(queue(restored,scope,labels).some(v=>v.n===undo.index)?scope:'all')
  remember(undefined);say('Decision undone')
 }
 useEffect(()=>{
  const panel=list.current,btn=panel?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if(!btn||!panel)return
  function reveal(){
  if(!btn||!panel)return
  const a=panel.getBoundingClientRect(),b=btn.getBoundingClientRect()
  if(b.bottom>a.bottom)panel.scrollTop+=b.bottom-a.bottom
  if(b.top<a.top)panel.scrollTop+=b.top-a.top
  if(b.left<a.left)panel.scrollLeft+=b.left-a.left
  if(b.right>a.right)panel.scrollLeft+=b.right-a.right
  }
  reveal()
  const observer=new ResizeObserver(reveal)
  observer.observe(panel)
  return ()=>observer.disconnect()
 },[episode,filter,labels,revision,focusOn])
 useEffect(()=>()=>{token.current++},[])
 async function load(job:Promise<FieldResult>){
  const ticket=++token.current
  loading(true);fail('')
  try{
   const d=await job
   if(ticket===token.current)open(readTabReview(fromField(d)))
  }catch(e){
   if(ticket===token.current)fail(e instanceof Error?e.message:'Could not load dataset.')
  }finally{if(ticket===token.current)loading(false)}
 }
 async function downloadLabels(){
  try{
   const body=await field!.documents![1].text()
   const current=cache.current
   if(!current||current.field!==field)return
   download('kinetic-labels.json',body)
   if(current.pendingLabels?.needsFile)update({...current,pendingLabels:{...current.pendingLabels,needsFile:false}})
  }
  catch{fail('Reopen your original folder to retrieve the label file.')}
 }
 async function inspect(files:FileList|null){
  if(!files?.length||busy||replace||incoming||comparison||queueOpen||splitOpen||snapshot||receipt)return
  fail('');say('')
  if(files.length!==1){fail(browserOnly?'Choose one CSV or JSONL log, or open a prepared folder.':'Choose one file. Use Capture → Batch videos for multiple recordings.');return}
  const file=files[0]
  if(!file.size){fail('That file is empty. Choose a recording or a robot action log.');return}
  if(file.type.startsWith('video/')||/\.(webm|mp4|mov|m4v)$/i.test(file.name)){if(browserOnly)fail('To compare video and motion, choose Open LeRobot folder and select a prepared folder with its manifest.');else go(file,'Capture');return}
  if(/\.zip$/i.test(file.name)){fail('Open Projects → Restore backup for a project ZIP. For a training ZIP, open the matching recording and choose Prepare split → Check ZIP.');return}
  if(/\.json$/i.test(file.name)){
   if(file.size>trajectoryLimits.maxBytes){fail('Review exceeds 8 MiB.');return}
   const ticket=++token.current
   loading(true)
   try{
    const body=await file.text()
    if(ticket!==token.current)return
    const incoming=restoreReview(data,body)
    if(data.project||data.tabSave==='on'||Object.values(checks).some(r=>r.decision||r.note?.trim()))
     compare({incoming,name:file.name})
    else open(incoming)
   }catch(e){if(ticket===token.current)fail(e instanceof PreparedReviewError?e.message:'Open the matching dataset first, then import its exported review JSON.')}
   finally{if(ticket===token.current)loading(false)}
   return
  }
  if(!/\.(jsonl|ndjson|csv)$/i.test(file.name)){fail(browserOnly?'Choose a CSV or JSONL log, or an exported Kinetic review JSON.':'Choose a JSONL or CSV log, or a video in MP4, MOV or WebM format.');return}
  if(file.size>trajectoryLimits.maxBytes){fail('File exceeds 8 MiB. Split it between episodes.');return}
  const ticket=++token.current
  loading(true)
  try{
   const bytes=await file.arrayBuffer()
   if(ticket!==token.current)return
   if(!/\.csv$/i.test(file.name)){
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
    if(isFlagFile(text)){preview(previewFlags(data,text));return}
   }
   const parsed=await localLog(file,bytes)
   if(ticket===token.current)open(parsed)
  }catch(e){if(ticket===token.current)fail((e instanceof TypeError?'Choose a UTF-8 log.':e instanceof Error?e.message:'Could not read this file.')+' The current dataset is unchanged.')}
  finally{if(ticket===token.current)loading(false)}
 }
 function advanced(){
  if(data.file)go(data.file,'Trajectories')
  else go(undefined,'Trajectories')
 }
 return <div className="dk" onDragOver={e=>{e.preventDefault();if(!splitOpen)hover(true)}} onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))hover(false)}}
  onDrop={e=>{e.preventDefault();hover(false);void inspect(e.dataTransfer.files)}}>
  {receipt&&field?.pack.local&&<LocalOrigin field={field} close={()=>showReceipt(false)}/>}
  {snapshot&&<SnapshotDialog files={snapshot} ready={d=>void load(Promise.resolve(d))} close={()=>scan(undefined)} open={()=>folder.current?.click()}/>}
  {comparison&&<CompareReviews data={data} {...comparison} cancel={()=>compare(undefined)}
   restore={()=>{ask({...data,checks:comparison.incoming.checks,episode:comparison.incoming.episode});compare(undefined)}}
   apply={(next,count)=>{
    compare(undefined)
    if(!queue(next,filter,labels).some(item=>item.n===episode))choose('all')
    track(undefined);resetStudy(undefined);remember(undefined)
    update(next)
    say('Review merged · '+count+(count===1?' episode':' episodes'))
   }}/>}
  {incoming&&<FlagPreview preview={incoming} cancel={()=>preview(undefined)} apply={()=>{
   open(incoming.next,true);setView(true);choose('flagged');preview(undefined)
   say('Flags imported · '+incoming.changes.length)
  }}/>}
  <div className="dk-heading">
   <div className="dk-name">
    <div className="dk-bread">{data.project?<><a className="kp-crumb" href="/?station=projects">Projects</a><ChevronRight/><b className="kp-title" title={data.project.name}>{data.project.name}</b></>:pack&&!field?.files?'Hugging Face':'Datasets'} <ChevronRight/> {pack?'LeRobot '+pack.format+' · '+pack.frames.toLocaleString('en-US')+' rows':data.file?'Local import':'Example dataset'}{pack?.local&&<button className="ko-source" onClick={()=>showReceipt(true)}>Local source <ArrowUpRight/></button>}</div>
    <div className="dk-line dk-title">
     <h1 title={data.name}>{data.name}</h1>
     <label className="dk-switch" title="Switch dataset"><ChevronsUpDown/><select aria-label="Dataset" disabled={busy||!!replace} value={field?.key??'other'}
       onChange={e=>void load(loadField(e.target.value as Key))}>
       {!field?.key&&<option disabled value="other">{data.name}</option>}
       {Object.entries(collections).map(([k,c])=><option value={k} key={k}>{c.name}</option>)}
     </select></label>
     {report.synthetic&&<span className="dk-tag">Synthetic</span>}
    </div>
   </div>
   <div className="dk-tools">
    <input type="file" hidden ref={folder} aria-label="LeRobot directory" {...{webkitdirectory:''}} multiple onChange={e=>{
     const files=Array.from(e.target.files??[])
     if(hasSnapshot(files))scan(files)
     else if(files.length)void load(importFolder(files))
     e.target.value=''
    }}/>
    <input type="file" hidden ref={input} aria-label="Station input" accept={fileTypes} onChange={e=>{void inspect(e.target.files);e.target.value=''}}/>
    {!report.synthetic&&<ProjectSave key={revision} data={data} labels={labels} disabled={busy||!!replace||!!incoming||!!comparison} complete={project=>{
     const current=cache.current
     if(current?.report===report)update({...current,project,tabSave:undefined,pendingLabels:undefined})
    }}/>}
    <button disabled={busy||!!replace} onClick={()=>input.current?.click()}><ArrowUpFromLine/>{busy?'Opening…':'Import'}</button>
    <button onClick={()=>{download('kinetic-'+(report.synthetic?'synthetic-':'')+'decisions.json',JSON.stringify(reviewFile(data),null,2));onReviewSaved?.(data);say('JSON export requested')}}><Download/>Export review</button>
    {field&&<Training key={'split:'+revision} data={data} labels={labels} filtered={filter!=='all'} visible={toggleSplit} review={next=>{
     track(next)
     if(!next)return
     const {n,frame,camera}=next.target
     say('');setView(next.start?.semantic??next.overlap?.semantic??next.check?.semantic??true);choose('all');resetStudy(undefined);arrive({frame,camera,axis:next.forecast?.axis});change(n);restart(i=>i+1)
    }}/>}
   </div>
  </div>
  {field?.inspection&&<>
   <MiningPanel key={'mine'+revision} data={data} disabled={busy||!!replace||!!incoming||!!comparison} attach={next=>{
    open(next,true)
    setView(true)
    say('Loaded verified proposals. Confirm each label before training.')
   }} locate={at=>{
    const index=pack!.episodes.findIndex(c=>c.id===at.episode)
    if(index<0)return
    choose('all');change(index);arrive({frame:at.frame,camera:at.camera});bump(n=>n+1)
   }}/>
   <FolderCheck key={revision} result={field.inspection}/>
  </>}
  {data.pendingLabels&&batch&&!data.project&&<div className="km-attached">
   <span role="status"><strong>Sarvam labels attached</strong> {data.pendingLabels.from?
    'Save project to keep a separate labelled copy. Your original project stays unchanged.':
    'Save project to keep the labels with this recording.'}</span>
   <button onClick={downloadLabels}><Download/> Download labels</button>
  </div>}
  {batch&&<div className="ml-switch">
   <div><button aria-pressed={!labels} onClick={()=>{track(undefined);setView(false);choose('all')}}>Motion audit</button><button aria-pressed={labels} onClick={()=>{setView(true);choose('all')}}>Training labels</button></div>
   <span>{labels?<>{eligible.length} eligible · {confirmed} confirmed</>:<>{batch.labels.filter(l=>l.proposed.kind==='recovery').length||'No'} recovery candidates</>}</span>
   {flagged>0&&<div className="ml-flag-tools">
    <button onClick={()=>{setView(true);filterBy('flagged',true,true)}}><Flag/>{flagged} flagged</button>
    {!!linked.length&&<button onClick={()=>filterBy('linked',true,true)}>{linked.length} linked {linked.length===1?'hold':'holds'}</button>}
    <button onClick={()=>download('kinetic-label-flags.jsonl',exportFlags(data),'application/x-ndjson')}><Download/>Export flags</button>
   </div>}
   {filter!=='all'?<button className="ml-jump" onClick={()=>choose('all')}>Show all episodes <X/></button>:
   !!repeated&&!batch.labels.some(l=>l.proposed.kind==='recovery')?<button className="ml-jump" onClick={()=>{setView(true);filterBy('repeats',true,true)}}>Review {repeated} {repeated===1?'repeat':'repeats'} <ArrowUpRight/></button>:
   batch.labels.some(l=>l.proposed.kind==='recovery')&&<button className="ml-jump" onClick={()=>{setView(true);filterBy('recovery',true,true)}}>Review recoveries <ArrowUpRight/></button>}
  </div>}
  {data.tabSave==='unavailable'&&<div className="dk-warn" role="alert">Tab copy unavailable. Export your review before leaving. Turn on tab saving to replace any old copy.</div>}
  {error&&<div className="dk-warn" role="alert">{error}<button aria-label="Dismiss" onClick={()=>fail('')}><X/></button></div>}
  {replace&&<div className="dk-warn" role="alert">{replace.report===report?'Replace all decisions and notes with the file? Pending entries will erase current decisions.':data.pendingLabels?.needsFile?'Replace this dataset? Save a project or download the new labels first to keep them.':'Replace this dataset? Export your current review first to keep its notes and decisions.'}
   <button onClick={()=>ask(undefined)}>Cancel</button>
   <button onClick={()=>open(replace,true)}>{replace.report===report?'Replace review':'Replace dataset'}</button>
  </div>}
  {visit&&<section className="sr-visit" aria-label="Split review" inert={!!replace||busy}>
   <div><b>Episode {visit.target.episode} · {visit.grip?.pending?(visit.checks===checks?'Pending training grip':'Training review'):visit.wrist?(visit.target.episode===visit.wrist.subject?'Wrist evidence':'Supports episode '+visit.wrist.subject):visit.check?(visit.target.episode===visit.check.subject?'ZIP check':'Linked to episode '+visit.check.subject):visit.target.split}</b>
    <span role="status">{visit.grip?(visit.checks!==checks?'Review changed · recheck matches':visit.target.episode===idx?visit.grip.label+' · F'+visit.target.frame:'Review in progress'):visit.wrist?(visit.checks!==checks?'Review changed · rerun the forecast':visit.target.episode===idx?'Clef · F'+visit.target.frame+' · '+visit.wrist.score.toFixed(5):'Review in progress'):visit.cameraRun?(visit.target.episode===idx?visit.cameraRun.view+' · Same image F'+visit.cameraRun.first+'–'+visit.target.frame:'Review in progress'):visit.overlap?'Other split · Ep '+visit.overlap.episode+' · '+visit.overlap.split:visit.forecast?(visit.checks===checks?'Forecast · +'+visit.forecast.step+(visit.forecast.step===1?' frame':' frames'):'Review changed · rerun the forecast'):visit.check?(visit.target.episode===idx?'Inspect review evidence':'Review in progress'):linkedHold(data,visit.target.n)?'Recovery on hold':checks[visit.target.episode]?.accepted?'Label confirmed':
     checks[visit.target.episode]?.decision==='exclude'?'Excluded':checks[visit.target.episode]?.flag?'Flagged':
      visit.start&&!visit.start.semantic&&checks[visit.target.episode]?.decision==='keep'?'Motion kept':
      idx===visit.target.episode?visit.start?'Review the recording':'Check the wrist evidence':'Review in progress'}</span></div>
   <button ref={back} onClick={()=>{visit.back();track(undefined)}}>{visit.start?'Back to split':visit.grip?'Back to grip comparison':visit.cameraRun?'Back to camera history':visit.overlap?'Back to overlap':visit.check?'Back to check':visit.forecast||visit.wrist?'Back to forecast':'Back to plan'} <ChevronRight/></button>
  </section>}
  <div className="dk-layout" ref={layout} data-recorded={!!field&&visible.length>0} data-focus={focusOn} inert={!!replace||busy}>
   <div className="dk-episodes">
    <div className="dk-line dk-ep-head">
     <EpisodeFinder key={revision+':'+labels} data={data} semantic={labels} filter={filter} count={visible.length} onToggle={toggleQueue}
      open={(n,scope,pin)=>{
       choose(scope);change(n);arrive(pin);resetStudy(undefined);restart(i=>i+1)
      }}/>
     <label><select aria-label="Filter episodes" value={filter} onChange={e=>filterBy(e.target.value)}>
      <option value="all">All</option><option value="ready">Ready</option><option value="attention">Needs attention</option>
      <option value="finished">Reviewed</option>{filter==='integrity'&&<option value="integrity">Data holds</option>}{labels&&<>{batch?.labels.some(l=>l.proposed.kind==='recovery')&&<option value="recovery">Recovery</option>}{batch?.labels.some(returnConflict)&&<option value="returns">Return conflicts</option>}{!!repeated&&<option value="repeats">Repeated wrist</option>}{hasSubset&&<option value="subset">Fewer targets</option>}<option value="eligible">Eligible</option><option value="flagged">Flagged</option>{!!linked.length&&<option value="linked">Linked holds</option>}<option value="unresolved">Withheld</option>{filter==='withheld'&&<option value="withheld">Still withheld</option>}</>}{field?.key==='ur5'&&<><option value="paired">Paired</option><option value="wrap">Wraps</option></>}{field?.key==='so101'&&<option value="idle">Dwell</option>}<option value="pending">Pending</option><option value="hold">Hold</option><option value="inspect">Inspect</option><option value="clean">Clean</option>
     </select><ChevronsUpDown/></label>
     {canFocus&&<button className="rf-focus" aria-label={focusOn?'Exit focus':'Focus review'} aria-pressed={focusOn}
      title={focusOn?'Restore the episode list':'Review the current queue one episode at a time'} onClick={toggleFocus}>
      {focusOn?<><Minimize2/>Exit</>:<><Maximize2/>Focus</>}
     </button>}
    </div>
    {focusOn&&<div className="rf-step" role="group" aria-label="Navigate filtered episodes">
     <button aria-label="Previous episode" aria-keyshortcuts="Shift+ArrowLeft" title="Previous episode (Shift + ←)" disabled={position===0} onClick={()=>shift(-1)}><ChevronLeft/></button>
     <div aria-live="polite" aria-atomic="true"><b>Episode {id(idx)}</b><span>{position+1} of {visible.length}</span></div>
     <button aria-label="Next episode" aria-keyshortcuts="Shift+ArrowRight" title="Next episode (Shift + →)" disabled={position+1===visible.length} onClick={()=>shift(1)}><ChevronRight/></button>
    </div>}
    {focusOn&&undo?<div className="rf-receipt">
     <span role="status">{undo.message}</span>
     <button onClick={revert}><RotateCcw/>Undo</button>
    </div>:focusOn&&<div className="rf-keys">Shift + ← → changes episode · Esc exits</div>}
    <div className="dk-choices" ref={list}>
     {visible.map(({v,n})=>{
      const reviewed=checks[v.episodeIndex]?.decision
      const linkedFlag=labels&&linkedHold(data,n)
      return <button key={v.episodeIndex} className="dk-episode" aria-pressed={n===episode} onClick={()=>change(n)}>
       <span>Episode {id(v.episodeIndex)}</span><Spark ep={v}/>
       {linkedFlag?<span data-kind="flag">On hold</span>:<span data-kind={reviewed??(labels?!canUse(batch?.labels[n])?'hold':batch?.labels[n].proposed.kind==='recovery'?'recovery':'transfer':v.status)}>{reviewed?reviewed==='flag'?'Flagged':reviewed==='keep'?labels&&checks[v.episodeIndex].accepted?'Confirmed':'Kept':'Excluded':labels?!canUse(batch?.labels[n])?'Withheld':batch?.labels[n].proposed.kind==='recovery'?'Recovery':'Transfer':v.status==='clean'?'Clean':v.status==='hold'?'Hold':field?v.issues.length+' '+(v.issues.length===1?'flag':'flags'):'Inspect'}</span>}
      </button>
     })}
     {!visible.length&&<button className="dk-no-match" onClick={()=>choose('all')}>No matches · Show all episodes</button>}
    </div>
    {stageFilter(filter)&&!!total?<div className="dk-meter">{filter==='ready'?'Ready for review':filter==='attention'?'Needs attention':'Reviewed'} · {total} {total===1?'episode':'episodes'} · {visible.reduce((sum,row)=>sum+row.v.frameCount,0).toLocaleString('en-US')} rows</div>:filter==='linked'&&!!total?<div className="dk-meter ml-awaiting"><Flag/>Resolve the earlier grip</div>:filter==='flagged'&&!!total?<div className="dk-meter ml-awaiting"><Flag/>{total===1?'One flag to resolve':total+' flags to resolve'}</div>:!!total&&<div className="dk-meter"><progress aria-label="Reviewed episodes" value={done} max={total}/><span>{done===total?filter==='all'?'Review complete':'Selection reviewed':done+' / '+total+' reviewed'}</span>
     {filter==='all'&&work.attention>0&&<button className="eq-needs" onClick={()=>filterBy('attention',labels,true)}>{work.attention} to check <ArrowUpRight/></button>}</div>}
   </div>
   {!!visible.length&&<EpisodePlayer {...{paired,pair,focusOn}} timing={timing} queueOpen={queueOpen||splitOpen||!!snapshot||receipt||!!comparison} initialPin={arrival??(labels&&filter==='repeats'?repeatPin(data,episode):labels&&isWorkFilter(filter)?labelPin(data,episode):undefined)} forecast={forecast} blocker={labels?linkedHold(data,episode):undefined} dependent={dependent?.prior===idx?dependent:undefined} key={revision+':'+idx+':'+labels+':'+jump} label={labels?batch?.labels[episode]:undefined} accepted={review?.accepted} flag={review?.flag} related={(n,pin)=>{arrive(pin);follow(pack!.episodes.findIndex(c=>c.id===n))}} ep={ep} example={!!report.synthetic} {...{field,clip,sibling}} onSibling={()=>follow(pack!.episodes.indexOf(sibling!))} reviewed={review?.decision} reportDecision={decision} canUndo={!!undo} undo={revert}
    note={review?.note??''} annotate={note=>update({...data,checks:{...checks,[idx]:{...review,note}}})}/>}
   {!visible.length&&<div className="dk-review ml-empty"><h3>No episodes match this filter</h3><p>Choose another filter to continue reviewing.</p></div>}
  </div>
  {!!visible.length&&<div className="dk-bottom">
   <div><b>Episode {id(idx)}</b> · {ep.frameCount} samples · {ep.fps?Number(ep.fps.toPrecision(4))+' Hz':'Unknown cadence'}</div>
   {clip?.part&&<span>{clip.part.replaceAll('_',' ')} · {clip.source}</span>}
   <span role="status">{focusOn&&undo?.message===status?'':status}</span>
   <button onClick={advanced}>Detailed audit <ArrowUpRight/></button>
  </div>}
  {pack&&!!visible.length&&<div className="dk-origin"><strong>{clip?.task}</strong> {pack.local?<span>Local recording · SHA-256 {pack.revision.slice(0,12)}… · CSV &amp; resized video</span>:<span>Adapted from <a href={sourceURL(pack)} target="_blank" rel="noreferrer">{pack.repo} ↗</a> · {pack.license==='CC-BY-4.0'?<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>:pack.license} · CSV &amp; resized video</span>}</div>}
  <div className="dk-more">
    {data.project?<span>Changes save in this browser. Choose Back up in Projects for a portable copy.</span>:field?.key&&batch?<><label className="ml-save"><input type="checkbox" checked={data.tabSave==='on'} onChange={e=>toggleTab(e.target.checked)}/>Save review in this tab</label>
      <span>{data.tabSave==='on'?'Decisions and notes survive reloads. Uncheck to erase the tab copy. Export to keep a file.':'Save a project or export a review to keep decisions after closing this tab.'}</span></>:
      <><FileUp/>{pack?'Import a review JSON to resume. Export before replacing data or reloading.':browserOnly?'Reopen the original log and import your review JSON to resume.':'Drop CSV, JSONL or video. Export before replacing data or reloading.'}</>}
    <button disabled={busy||!!replace} title="Inspect a raw snapshot or open a folder prepared with field.py" onClick={()=>folder.current?.click()}>Open LeRobot folder</button>
    {!data.pendingLabels&&field?.annotations&&field.documents?.[1]&&<button onClick={downloadLabels}>Download labels</button>}
    {data.file&&<button onClick={()=>void load(loadField('ur5'))}>Return to UR5</button>}
  </div>
  {drag&&<div className="dk-drop"><FileUp/>{browserOnly?'Drop one robot log':'Drop one robot log or video'}</div>}
 </div>
}
