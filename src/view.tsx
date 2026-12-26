import {CheckTrace} from './Language.tsx'
import {SpeechEvidence} from './VoicePanel.tsx'
import {alignedWords} from './voiceTrace.ts'
import {instructionConflict} from './instruction.ts'
import {TaskComparison} from './TaskComparison.tsx'
import {AuditPanel} from './AuditPanel.tsx'
import {auditSummary,type AuditReport} from './forensics.ts'
import React,{useEffect,useRef,useState,useMemo} from 'react'
import {ArrowRight,AudioLines,Check,ChevronsRight,Clock3,Download,FileCheck2,Pause,Play,RotateCcw,ScanLine,TriangleAlert,Volume2,X} from 'lucide-react'
import {type Capture,type Take,makeTake,download,pack} from './archive.ts'
import {type Block,type Task,type Status,type Command,type Outcome,cap,cue,time,titles,other} from './domain.ts'
import {blocks,bins,homes,evaluate,finalFrame,type Sample,type Result} from './engine.ts'
import {type Scene,scenarios,draw} from './scene.ts'
import {post} from './speech.ts'
import {StepBack,StepForward,Repeat,Columns2} from 'lucide-react'
import {continuity,type ContinuityIssue} from './continuity.ts'
import {eventWindow,frameIndex,loopTime,playerKey,stepTime} from './playback.ts'
export const shortId=(t:Take)=>t.id.slice(0,7).toUpperCase()
export function TaskLine({task}:{task:Task}){
 return <div className="taskline"><span><i className={task.object}/>{cap(task.object)} block</span><ArrowRight size={17}/><span><i className={task.bin}/>{cap(task.bin)} bin</span></div>
}
export function StatusPill({status}:{status:Status}){
 return <span className={'chip '+status}><b/>{status==='ready'?'Ready':status==='review'?'Review':status==='block'||status==='bin'?'Held':status==='running'?'Tracking':'Waiting'}</span>
}
export function Overlay({sample,path,task,alert=false,guide=false}:{sample?:Sample,path:Sample[],task:Task,alert?:boolean,guide?:boolean}){
 return <svg viewBox="0 0 960 540" className="overlay" aria-hidden="true">
  {guide&&Object.values(bins).map((z,i)=><g key={i}>
   <rect x={(z.x-z.w/2)*960} y={(z.y-z.h/2)*540} width={960*z.w} height={540*z.h} fill={i?'#ffc44a42':'#6598ff55'} stroke={i?'#ffcf6b':'#89b3ff'} strokeWidth={3} rx={14}/>
   <text x={960*z.x} y={540*z.y+6} textAnchor="middle" fontSize={18} fill="white" stroke="#20343a" paintOrder="stroke" strokeWidth={4}>{i?'B  /  GOLD':'A  /  BLUE'}</text>
  </g>)}
  {blocks.map(k=>{
   const b=sample?.[k],box=b||homes[k],a=alert&&k!==task.object
   const color=a?'#cb3e12':k===task.object?'#102a2d':'#33534f'
   const w=box.w*960+17,h=box.h*540+17,x=box.x*960-w/2,y=box.y*540-h/2
   const label=(k==='red'?'R1':'G1')+(a?'  MOVED':k===task.object?'  TARGET':'')
   return <g key={k}>
    {guide&&<rect x={(homes[k].x-.061)*960} y={(homes[k].y-.10)*540} width={.122*960} height={.2*540} rx={8} fill={k==='red'?'#fc715722':'#6dec9622'} strokeWidth={3} strokeDasharray="6 5" stroke={k==='red'?'#ff8f83':'#91fec5'}/>}
    {path.length>1&&[8,4].map(stroke=><path key={stroke} d={path.map((s,i)=>s[k]?((i&&path[i-1][k])?'L':'M')+s[k]!.x*960+' '+s[k]!.y*540:'').join(' ')} fill="none" stroke={stroke===8?'#ffffffbf':a?'#f65014':'#193436'} strokeWidth={stroke} strokeLinejoin="round" strokeLinecap="round"/>)}
    {(b||guide)&&<g transform={'translate('+x+' '+y+')'}>
     <rect width={w} height={h} fill="none" stroke={color} rx="9" strokeWidth={3} strokeDasharray={!b?'5 6':undefined}/>
     <rect y={y<36?h+3:-31} width={label.length>3?124:44} height="29" rx="5" fill={color}/>
     <text x="10" y={y<36?h+24:-10} fontSize={17} fontFamily="monospace" fill="white" fontWeight="bold">{label}</text>
    </g>}
   </g>
  })}
 </svg>
}
export function Evidence({c,t,hidden=false}:{c:Capture,t:number,hidden?:boolean}){
 const canvas=useRef<HTMLCanvasElement>(null)
 const idx=frameIndex(c.samples,t),frame=c.samples[idx]
 const visible=c.samples.slice(0,idx+1)
 const outcome=evaluate(visible,c.command.task)
 useEffect(()=>{if(c.scene)draw(canvas.current!.getContext('2d')!,c.scene,frame.t,c.command.task)},[c,frame])
 return <div className="image">
 {c.scene?<canvas width={960} height={540} ref={canvas} aria-label="Rendered transfer scene"/>:<img src={c.frames?.[idx]} alt="Station frame"/>}
 {!hidden&&<Overlay guide={!c.scene} task={c.command.task} sample={frame} path={visible} alert={outcome.status==='block'}/>}
 <span className="rec"><b/>{c.scene||c.origin==='test'?'SIMULATION':c.origin==='video'?'VIDEO':'CAM 01'}</span>
 <span className="frame">Frame {idx+1} / {c.samples.length} · {time(frame.t)}</span>
 </div>
}
export function Timeline({c,t,setT,outcome,issue,keyboard,description}:{c:Capture,t:number,setT:(n:number)=>void,outcome:Result,issue:ContinuityIssue|null,keyboard:React.KeyboardEventHandler<HTMLInputElement>,description:string}){
 const dur=Math.max(1,c.samples.at(-1)!.t)
 const pct=(n:number)=>(n/dur*100)+'%'
 return <div className="timeline">
 <div className="row"><h3>Evidence timeline</h3><span className="muted mono">{time(t)} / {time(dur)}</span></div>
 <div className="axis"><span/><div className="ticks">{Array.from({length:7},(_,i)=><span key={i}>{Number((dur*i/6000).toFixed(1))}s</span>)}</div></div>
 <div className="lanes">
 {blocks.map(k=><div className="lane" key={k}><label><i className={k}/>{cap(k)}</label><div className="track">
 {c.samples.map((s,i)=>{
  const b=s[k],p=c.samples[0][k]
  if(b&&p&&Math.hypot(b.x-p.x,b.y-p.y)<.035)return null
  return <span key={s.t} className={'chunk '+(!b?'missing':k)} style={{left:pct(s.t),width:pct((c.samples[i+1]?.t??dur)-s.t+.5)}}/>
 })}
 </div></div>)}
 <div className="scrub">
 <div className="band" style={{left:pct(outcome.onset),width:pct(outcome.at-outcome.onset)}}/>
 {issue&&<div className="band late" style={{left:pct(issue.at),width:pct(issue.through-issue.at)}}/>}
 <span className="needle" style={{left:pct(t)}}/>
 <input aria-label="Seek through take" aria-valuetext={description} type="range" min={0} max={dur} value={t} onKeyDown={keyboard} onChange={e=>setT(+e.target.value)}/>
 </div></div>
 <div className="legend"><span><b/>Away from home</span><span><b/>Missing evidence</span><button onClick={()=>setT(outcome.at)}><Clock3 size={14}/> Jump to decision · {time(outcome.at)}</button></div>
 {issue&&<button className="late-jump" onClick={()=>setT(issue.at)}>Change after placement · {time(issue.at)} <ArrowRight/></button>}
 </div>
}
export function Speak({task,status,enabled,auto=false}:{task:Task,status:Outcome,enabled:boolean,auto?:boolean}){
 const [lang,setLang]=useState<'hi-IN'|'en-IN'>(()=>{
  try{return window.localStorage.getItem('kt-lang')==='en-IN'?'en-IN':'hi-IN'}catch{return 'hi-IN'}
 })
 const [msg,setMsg]=useState(''),player=useRef<HTMLAudioElement|null>(null),serial=useRef(0)
 function stop(){serial.current++;player.current?.pause();setMsg('')}
 async function play(){
  stop()
  const id=serial.current
  setMsg('Generating…')
  try{
   const {audio,cached}=await post<{audio:string,cached:boolean}>('voice',{task,status,lang})
   if(id!==serial.current)return
   const a=player.current=new Audio('data:audio/wav;base64,'+audio)
   a.onended=()=>setMsg(cached?'Cached audio':'Bulbul v4 Flash')
   await a.play()
   setMsg('Playing…')
  }catch{if(id===serial.current)setMsg('Voice unavailable. Read the cue.')}
 }
 useEffect(()=>{if(auto&&enabled)void play();return ()=>{serial.current++;player.current?.pause()}},[status,task])
 function language(l:typeof lang){
  stop();setLang(l)
  try{window.localStorage.setItem('kt-lang',l)}catch{/* Keep this session's preference when persistence is unavailable. */}
 }
 return <div className="speak"><div className="row"><small>OPERATOR CUE</small><div className="switch">{(['hi-IN','en-IN'] as const).map(l=><button key={l} aria-pressed={lang===l} className={lang===l?'selected':''} onClick={()=>language(l)}>{l==='hi-IN'?'हिंदी':'EN'}</button>)}</div></div>
 <div className="cue"><button aria-label="Play operator cue" className="icon" disabled={!enabled} title="Play with Bulbul v4 Flash" onClick={()=>msg==='Playing…'?stop():play()}>{msg==='Playing…'?<Pause/>:<Volume2/>}</button><span lang={lang}>{cue(task,status,lang)}</span></div>
 <span className="tiny">{enabled?msg||'Bulbul v4 Flash · click to hear':'Text only · Sarvam offline'}</span></div>
}
export function Compare({c,result,hold}:{c:Capture,result:Result,hold?:string}){
 const passes=finalFrame(c.samples.at(-1)!,c.command.task)
 return <div className="compare"><div className="row"><h3>Why check the full take?</h3><span className="mono muted">{c.samples.length} frames</span></div>
 <div className="contrast"><div><small>FINAL FRAME ONLY</small><strong>{passes?'Pass':'Hold'}</strong><p>{passes?'The correct block ends inside the target.':'No confirmed target placement in the last frame.'}</p></div><ChevronsRight/><div><small>KINETIC · FULL TRACE</small><strong>{!hold&&result.status==='ready'?'Ready':'Hold'}</strong><p>{hold||result.reason}</p></div></div></div>
}
export function EvidenceComparison({c,t,hidden,state,lastPass}:{
 c:Capture,t:number,hidden:boolean,state:'Ready'|'Inspect'|'Hold',lastPass:boolean
}){
 const end=c.samples.at(-1)!.t
 return <div className="split-evidence">
  <div><Evidence c={c} t={t} hidden={hidden}/><div><small>Full take</small><strong className={state==='Ready'?'pass':''}>{state}</strong></div></div>
  <div><Evidence c={c} t={end} hidden/><div><small>Final frame alone</small><strong className={lastPass?'pass':''}>{lastPass?'Pass':'Hold'}</strong></div></div>
  <p>Scrub the motion while the last frame stays fixed. {lastPass&&state==='Hold'?'The target finishes in the right bin. The full sequence still requires a hold.':lastPass?'The last image shows placement. Check which block moved and how long it stayed.':'The final image cannot confirm a successful placement.'}</p>
 </div>
}
export function Player({c,stored,enabled,save,change,scene,retry,select}:{c:Capture,stored?:Take,enabled:boolean,save:(t:Take)=>Promise<void>,change?:(s:Scene)=>void,scene?:Scene,retry:()=>void,select:(t:Take)=>void}){
 const alive=useRef(true)
 useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
 const outcome=useMemo(()=>evaluate(c.samples,c.command.task,true),[c])
 const dur=c.samples.at(-1)!.t
 const recorded=useMemo(()=>continuity(c.samples,c.command.task,outcome),[c,outcome])
 const [t,seek]=useState(recorded?recorded.through:c.scene==='detour'?Math.min(dur,3000):Math.min(dur,outcome.at+200)),[play,setPlay]=useState(false),[hide,toggle]=useState(false)
 const [audit,report]=useState<AuditReport|null>(null)
 const current=audit&&audit.id===stored?.id?audit:null
 const [note,write]=useState(''),[active,setActive]=useState(-1)
 const decoded=current?.continuity?.decoded
 const issue=decoded&&(!recorded||recorded.severity==='inspect'&&decoded.severity==='discrepancy')?decoded:recorded
 const lateHold=issue?.severity==='discrepancy'
 const conflict=useMemo(()=>instructionConflict(c.command),[c.command])
 const hold=conflict||(lateHold?issue.reason:current?.level==='discrepancy'?current.findings[0]?.reason||'Visual evidence mismatch.':undefined)
 const flaggedAt=lateHold?issue.at:current?.findings[0]?.at??outcome.onset
 const [loop,repeat]=useState(false)
 const [compare,split]=useState(false)
 const lastPass=finalFrame(c.samples.at(-1)!,c.command.task)
 const slider=useRef<HTMLInputElement>(null)
 const focusStart=issue?.at??outcome.onset,focusEnd=issue?.through??outcome.at
 const windowMs=useMemo(()=>eventWindow(c.samples,focusStart,focusEnd),[c,focusStart,focusEnd])
 const frame=frameIndex(c.samples,t)
 const description='Frame '+(frame+1)+' of '+c.samples.length+' at '+c.samples[frame].t+' milliseconds'
 const at=(v:number)=>{seek(v);setPlay(false);repeat(false)}
 function inspect(ms:number){
  at(ms);slider.current?.focus({preventScroll:true});slider.current?.closest('section')?.scrollIntoView({block:'center'})
 }
 function togglePlay(){
  if(play){at(t);return}
  if(t>=dur)seek(0)
  setPlay(dur>0)
 }
 function toggleLoop(){
  if(loop){at(t);return}
  if(windowMs.end<=windowMs.start)return
  seek(windowMs.start);repeat(true);setPlay(true)
 }
 function keyboard(e:React.KeyboardEvent<HTMLInputElement>){
  if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||e.nativeEvent.isComposing)return
  const action=playerKey(e.key,c.samples,t,outcome.onset,outcome.at)
  if(action===undefined)return
  e.preventDefault()
  if(typeof action==='number')at(action)
  else if(!e.repeat)action==='play'?togglePlay():toggleLoop()
 }
 useEffect(()=>{
  if(!play)return
  const start=performance.now()
  let frame=0
  function step(){
   const elapsed=performance.now()-start
   if(loop)seek(loopTime(windowMs,elapsed*.5))
   else{
    seek(Math.min(dur,t+elapsed))
    if(t+elapsed>=dur){setPlay(false);return}
   }
   frame=requestAnimationFrame(step)
  }
  frame=requestAnimationFrame(step)
  return ()=>cancelAnimationFrame(frame)
 },[play,dur,loop,windowMs])
 const cmd=c.command,ok=outcome.status==='ready'&&!hold
 const words=alignedWords(cmd)
 const blocked=!!hold||!current||current.level==='discrepancy'||(current.level==='inspect'&&!note.trim())
 const review=async(verdict:Take['review'])=>{
  if(verdict==='accepted'&&blocked)return
  const proof=current?auditSummary(current):undefined
  const r:Take={...(stored||makeTake(c)),audit:proof,review:verdict,note,reviewedAt:new Date().toISOString()}
  try{await save(r);if(alive.current)select(r)}catch{/* Keep the existing review and its note on a write conflict. */}
 }
 return <>
 <div className="workgrid">
  <section className="panel visual">
   <div className="row head">
   {change?<select className="scene" aria-label="Replay scenario" value={scene} onChange={e=>change(e.target.value as Scene)}>{Object.entries(scenarios).map(([k,v],i)=><option key={k} value={k}>{'0'+(i+1)+'  /  '+v}</option>)}</select>:<h3>Take {stored&&shortId(stored)}</h3>}
   <div className="compare-actions">
    <button aria-pressed={compare} disabled={c.samples.length<2} className={'sub '+(compare?'active':'')} onClick={()=>{
     if(!compare&&t>=dur)at(hold?flaggedAt:outcome.at)
     split(!compare)
    }}><Columns2/> {compare?'Single view':'Compare ending'}</button>
    <button aria-pressed={!hide} className={'sub '+(!hide?'active':'')} onClick={()=>toggle(!hide)}><ScanLine size={16}/> {hide?'Show tracks':'Tracks on'}</button>
   </div></div>
   {compare?<EvidenceComparison c={c} t={t} hidden={hide} state={ok?issue?'Inspect':'Ready':'Hold'} lastPass={lastPass}/>:<Evidence c={c} t={t} hidden={hide}/>}
   <div className="controls"><button className="icon play" disabled={!dur} aria-label={play?'Pause':'Play take'} onClick={togglePlay}>{play?<Pause/>:<Play fill="currentColor"/>}</button>
   <button className="icon" aria-label="Restart" onClick={()=>at(0)}><RotateCcw size={17}/></button>
   <input ref={slider} type="range" aria-label="Playback" aria-valuetext={description} aria-keyshortcuts="ArrowLeft ArrowRight Space O D L Home End" min={0} max={dur||1} value={t} onKeyDown={keyboard} onChange={e=>at(+e.target.value)}/>
   <span className="mono">{time(t)}</span></div>
   <div className="frame-tools">
    <button className="icon" aria-label="Previous frame" title="Previous frame" disabled={!frame} onClick={()=>at(stepTime(c.samples,t,-1))}><StepBack/></button>
    <button className="icon" aria-label="Next frame" title="Next frame" disabled={frame===c.samples.length-1} onClick={()=>at(stepTime(c.samples,t,1))}><StepForward/></button>
    <button className={'sub '+(loop?'active':'')} aria-pressed={loop} disabled={windowMs.start===windowMs.end} onClick={toggleLoop}><Repeat/> {loop?'Stop loop':issue?'Loop change':'Loop decision'} · ½×</button>
    <details><summary>Keys</summary><p>Focus either slider. Use ← → for one frame, Space for play or pause, Home and End for the first and last frames, O for onset, D for the decision and L to loop the highlighted event.</p></details>
   </div>
   <Timeline c={c} outcome={outcome} t={t} setT={at} issue={issue} keyboard={keyboard} description={description}/>
  </section>
  <aside className="panel right">
   <div className="row"><small>INSTRUCTION</small><span className="provider"><AudioLines size={15}/>{cmd.source==='Local'?'Local parser':c.scene?'Sarvam · saved':'Sarvam'}</span></div>
   <div className="quote">{words.length?words.map((w,i)=><button key={i} aria-pressed={active===i} className={active===i?'word on':'word'} onClick={()=>setActive(active===i?-1:i)}>{w.text}</button>):cmd.text}</div>
   {!!words.length&&<p className="muted smalltext">{active<0?'Select a word to inspect speech timing':words[active]?.start==null||words[active]?.end==null?'Word timing unavailable':'Speech clock · '+words[active].start+' – '+words[active].end+' s'}</p>}
   <SpeechEvidence cmd={cmd} active={active}/>
   {cmd.gloss&&<p className="gloss">{cmd.gloss}</p>}
   {cmd.warning&&<p className="warning">{cmd.warning}</p>}
   <TaskLine task={cmd.task}/><CheckTrace cmd={cmd}/>
   <div className={'verdict '+(ok&&!issue?'positive':'')}><div className="row"><span>{ok&&!issue?<Check/>:<TriangleAlert/>} {time(hold?flaggedAt:outcome.at)}</span>{hold?<span className="chip block">Audit hold</span>:issue?<span className="chip review">Inspect</span>:<StatusPill status={outcome.status}/>}</div>
   <h2>{conflict?'Instruction conflict':hold?lateHold?'Placement changed':'Visual check failed':issue?'Check placement':titles[outcome.status]}</h2>
   <p>{hold||issue?.reason||outcome.reason}</p>
   {hold&&<p className="first-verdict">Motion at {time(outcome.at)} · {titles[outcome.status]}</p>}
   <button onClick={()=>inspect(hold?flaggedAt:issue?.at??outcome.onset)}>{conflict?'Inspect motion':hold||issue?'Inspect flagged frame':'Inspect onset at '+time(outcome.onset)} <ArrowRight size={15}/></button></div>
   {!hold&&!issue&&<Speak task={cmd.task} status={outcome.status as Outcome} enabled={enabled}/>}
   <div className="actions">
   {!stored?<><button className="primary" onClick={retry}>{ok?'Record live take':'Try clean transfer'} <ArrowRight/></button>
   <button className="secondary" onClick={async()=>{const r=makeTake(c);try{await save(r);if(alive.current)select(r)}catch{/* Queue reports write failures. */}}}><FileCheck2/> Save to review</button></>:<>
    {stored.review==='pending'?<>
    <input placeholder={ok&&current?.level==='inspect'?'Note required to approve':'Reviewer note (optional)'} aria-label="Reviewer note" value={note} maxLength={360} onChange={e=>write(e.target.value)}/>
    {ok&&blocked&&<p className="warning">{!current?'Waiting for the independent pixel check below.':current.level==='inspect'?'Inspect the flagged evidence below and add a reviewer note.':'Independent check disagrees. This take must stay out of the dataset.'}</p>}
    {ok&&<button disabled={blocked} className="primary" onClick={()=>review('accepted')}><Check/> Approve take</button>}
    <button className="secondary" onClick={()=>review('excluded')}><X/> Exclude from dataset</button>
    </>:<><p className="reviewed">{cap(stored.review)} · {stored.note||'No note'}</p>
    {stored.review==='accepted'&&hold&&<p role="alert" className="warning">This earlier approval conflicts with the current audit. Keep the individual file for review and collect a replacement before using this evidence.</p>}</>}
    <button className={ok?'secondary':'primary'} onClick={retry}>Start linked retry <ArrowRight/></button>
    <button className="sub" onClick={async()=>download(shortId(stored)+'.kinetic.json',await pack(stored))}><Download/> Export evidence</button>
   </>}
   </div>
  </aside>
 </div>
 {stored&&current&&<div className="panel kf-standalone"><TaskComparison take={stored} report={current} inspect={inspect}/></div>}
 {stored&&<AuditPanel take={stored} onReport={report} inspect={inspect}/>}
 <Compare c={c} result={outcome} hold={hold}/>
 {c.scene&&<p className="footnote">Synthetic motion · Saved Saaras v4 transcript of Bulbul-generated speech · 105B Conversations task extraction · Mayura translation. Speech and motion have separate clocks.</p>}
 </>
}
