import {CheckTrace} from './Language.tsx'
import {SpeechEvidence} from './VoicePanel.tsx'
import {alignedWords} from './voiceTrace.ts'
import {AuditPanel} from './AuditPanel.tsx'
import {auditSummary,type AuditReport} from './forensics.ts'
import React,{useEffect,useRef,useState,useMemo} from 'react'
import {ArrowRight,AudioLines,Check,ChevronsRight,Clock3,Download,FileCheck2,Pause,Play,RotateCcw,ScanLine,TriangleAlert,Volume2,X} from 'lucide-react'
import {type Capture,type Take,makeTake,download,pack} from './archive.ts'
import {type Block,type Task,type Status,type Command,type Outcome,cap,cue,time,titles,other} from './domain.ts'
import {blocks,bins,homes,evaluate,finalFrame,type Sample,type Result} from './engine.ts'
import {type Scene,scenarios,draw} from './scene.ts'
import {post} from './speech.ts'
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
 const idx=Math.max(0,c.samples.findLastIndex(s=>s.t<=t)),frame=c.samples[idx]
 const visible=c.samples.slice(0,idx+1)
 const outcome=evaluate(visible,c.command.task)
 useEffect(()=>{if(c.scene)draw(canvas.current!.getContext('2d')!,c.scene,frame.t,c.command.task)},[c,frame])
 return <div className="image">
 {c.scene?<canvas width={960} height={540} ref={canvas} aria-label="Rendered transfer scene"/>:<img src={c.frames?.[idx]} alt="Station frame"/>}
 {!hidden&&<Overlay guide={!c.scene} task={c.command.task} sample={frame} path={visible} alert={outcome.status==='block'}/>}
 <span className="rec"><b/>{c.scene||c.origin==='test'?'SIMULATION':c.origin==='video'?'VIDEO':'CAM 01'}</span>
 <span className="frame">F{String(idx).padStart(3,'0')}  ·  {time(frame.t)}</span>
 </div>
}
export function Timeline({c,t,setT,outcome}:{c:Capture,t:number,setT:(n:number)=>void,outcome:Result}){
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
 <span className="needle" style={{left:pct(t)}}/>
 <input aria-label="Seek through take" type="range" min={0} max={dur} value={t} onChange={e=>setT(+e.target.value)}/>
 </div></div>
 <div className="legend"><span><b/>Away from home</span><span><b/>Missing evidence</span><button onClick={()=>setT(outcome.at)}><Clock3 size={14}/> Jump to decision · {time(outcome.at)}</button></div>
 </div>
}
export function Speak({task,status,enabled,auto=false}:{task:Task,status:Outcome,enabled:boolean,auto?:boolean}){
 const [lang,setLang]=useState<'hi-IN'|'en-IN'>(()=>localStorage.getItem('kt-lang')==='en-IN'?'en-IN':'hi-IN')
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
 return <div className="speak"><div className="row"><small>OPERATOR CUE</small><div className="switch">{(['hi-IN','en-IN'] as const).map(l=><button key={l} className={lang===l?'selected':''} onClick={()=>{stop();setLang(l);localStorage.setItem('kt-lang',l)}}>{l==='hi-IN'?'हिंदी':'EN'}</button>)}</div></div>
 <div className="cue"><button aria-label="Play operator cue" className="icon" disabled={!enabled} title="Play with Bulbul v4 Flash" onClick={()=>msg==='Playing…'?stop():play()}>{msg==='Playing…'?<Pause/>:<Volume2/>}</button><span lang={lang}>{cue(task,status,lang)}</span></div>
 <span className="tiny">{enabled?msg||'Bulbul v4 Flash · click to hear':'Text only · Sarvam offline'}</span></div>
}
export function Compare({c,result}:{c:Capture,result:Result}){
 const passes=finalFrame(c.samples.at(-1)!,c.command.task)
 return <div className="compare"><div className="row"><h3>Why check the full take?</h3><span className="mono muted">{c.samples.length} frames</span></div>
 <div className="contrast"><div><small>FINAL FRAME ONLY</small><strong>{passes?'Pass':'Hold'}</strong><p>{passes?'The correct block ends inside the target.':'No confirmed target placement in the last frame.'}</p></div><ChevronsRight/><div><small>KINETIC · FULL TRACE</small><strong>{result.status==='ready'?'Ready':'Hold'}</strong><p>{result.reason}</p></div></div></div>
}
export function Player({c,stored,enabled,save,change,scene,retry,select}:{c:Capture,stored?:Take,enabled:boolean,save:(t:Take)=>Promise<void>,change?:(s:Scene)=>void,scene?:Scene,retry:()=>void,select:(t:Take)=>void}){
 const alive=useRef(true)
 useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
 const outcome=useMemo(()=>evaluate(c.samples,c.command.task,true),[c])
 const dur=c.samples.at(-1)!.t
 const [t,seek]=useState(c.scene==='detour'?3000:Math.min(dur,outcome.at+200)),[play,setPlay]=useState(false),[hide,toggle]=useState(false)
 const [audit,report]=useState<AuditReport|null>(null)
 const current=audit&&audit.id===stored?.id?audit:null
 const [note,write]=useState(''),[active,setActive]=useState(-1)
 const at=(v:number)=>{seek(v);setPlay(false)}
 useEffect(()=>{
  if(!play)return
  const start=performance.now()-t
  let frame=0
  function step(){const now=performance.now()-start;seek(Math.min(dur,now));if(now>=dur)setPlay(false);else frame=requestAnimationFrame(step)}
  frame=requestAnimationFrame(step)
  return ()=>cancelAnimationFrame(frame)
 },[play,dur])
 const cmd=c.command,ok=outcome.status==='ready'
 const words=alignedWords(cmd)
 const blocked=!current||current.level==='discrepancy'||(current.level==='inspect'&&!note.trim())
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
   <button className={'sub '+(!hide?'active':'')} onClick={()=>toggle(!hide)}><ScanLine size={16}/> {hide?'Show tracks':'Tracks on'}</button></div>
   <Evidence c={c} t={t} hidden={hide}/>
   <div className="controls"><button className="icon play" aria-label={play?'Pause':'Play take'} onClick={()=>{if(t>=dur)seek(0);setPlay(!play)}}>{play?<Pause/>:<Play fill="currentColor"/>}</button>
   <button className="icon" aria-label="Restart" onClick={()=>at(0)}><RotateCcw size={17}/></button>
   <input type="range" aria-label="Playback" min={0} max={dur||1} value={t} onChange={e=>at(+e.target.value)}/>
   <span className="mono">{time(t)}</span></div>
   <Timeline c={c} outcome={outcome} t={t} setT={at}/>
  </section>
  <aside className="panel right">
   <div className="row"><small>INSTRUCTION</small><span className="provider"><AudioLines size={15}/>{cmd.source==='Local'?'Local parser':c.scene?'Sarvam · saved':'Sarvam'}</span></div>
   <div className="quote">{words.length?words.map((w,i)=><button key={i} aria-pressed={active===i} className={active===i?'word on':'word'} onClick={()=>setActive(active===i?-1:i)}>{w.text}</button>):cmd.text}</div>
   {!!words.length&&<p className="muted smalltext">{active<0?'Select a word to inspect speech timing':words[active]?.start==null||words[active]?.end==null?'Word timing unavailable':'Speech clock · '+words[active].start+' – '+words[active].end+' s'}</p>}
   <SpeechEvidence cmd={cmd} active={active}/>
   {cmd.gloss&&<p className="gloss">{cmd.gloss}</p>}
   {cmd.warning&&<p className="warning">{cmd.warning}</p>}
   <TaskLine task={cmd.task}/><CheckTrace cmd={cmd}/>
   <div className={'verdict '+(ok?'positive':'')}><div className="row"><span>{ok?<Check/>:<TriangleAlert/>} {time(outcome.at)}</span><StatusPill status={outcome.status}/></div>
   <h2>{titles[outcome.status]}</h2><p>{outcome.reason}</p>
   <button onClick={()=>at(Math.max(0,outcome.onset-100))}>Inspect onset at {time(outcome.onset)} <ArrowRight size={15}/></button></div>
   <Speak task={cmd.task} status={outcome.status as Outcome} enabled={enabled}/>
   <div className="actions">
   {!stored?<><button className="primary" onClick={retry}>{ok?'Record live take':'Try clean transfer'} <ArrowRight/></button>
   <button className="secondary" onClick={async()=>{const r=makeTake(c);try{await save(r);if(alive.current)select(r)}catch{/* Queue reports write failures. */}}}><FileCheck2/> Save to review</button></>:<>
    {stored.review==='pending'?<>
    <input placeholder="Reviewer note (optional)" aria-label="Reviewer note" value={note} maxLength={360} onChange={e=>write(e.target.value)}/>
    {ok&&blocked&&<p className="warning">{!current?'Waiting for the independent pixel check below.':current.level==='inspect'?'Inspect the flagged evidence below and add a reviewer note.':'Independent check disagrees. This take must stay out of the dataset.'}</p>}
    {ok&&<button disabled={blocked} className="primary" onClick={()=>review('accepted')}><Check/> Approve take</button>}
    <button className="secondary" onClick={()=>review('excluded')}><X/> Exclude from dataset</button>
    </>:<p className="reviewed">{cap(stored.review)} · {stored.note||'No note'}</p>}
    <button className={ok?'secondary':'primary'} onClick={retry}>Start linked retry <ArrowRight/></button>
    <button className="sub" onClick={async()=>download(shortId(stored)+'.kinetic.json',await pack(stored))}><Download/> Export evidence</button>
   </>}
   </div>
  </aside>
 </div>
 {stored&&<AuditPanel take={stored} onReport={report}/>}
 <Compare c={c} result={outcome}/>
 {c.scene&&<p className="footnote">Synthetic motion · Saved Saaras v4 transcript of Bulbul-generated speech · 105B Conversations task extraction · Mayura translation. Speech and motion have separate clocks.</p>}
 </>
}
