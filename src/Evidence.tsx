import {aggregate,aloha} from './aloha.ts'
import {SarvamStages,Translation,Vision,Voice,type Stage} from './SarvamStages.tsx'
import {useEffect,useMemo,useRef,useState,useImperativeHandle,type Ref} from 'react'
import {ArrowRight,ArrowUpRight,AudioLines,ChevronDown,ChevronLeft,ChevronRight,Download,MoveDiagonal2,Pause,Play,Rewind,ScanLine,X} from 'lucide-react'
import signal from './reviewSignals.json'
import {all,controlWins,held,study,studyCSV,totalTests,totals,trials,samples} from './homeStudy.ts'

const git='https://github.com/abhinav-nav/Kinetic'
const src='https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj'
const num=(n:number)=>n.toLocaleString('en-US')
const label=(n:number)=>Math.abs(n).toFixed(2)+'% '+(n<0?'lower':'higher')
const zero=(n:number)=>String(n).padStart(3,'0')
type Recording=13|14|19|20
const frameOf=(id:Recording)=>signal[id].picks.find(p=>p.color==='red')?.frame??0
const stageTitle:Record<Stage,string>={'105B':'Label review',Clef:'Pick order',Mayura:'Correction',Samvaad:'Voice review'}
function Footage({id,ref}:{id:Recording,ref:Ref<(n:number)=>void>}){
 const video=useRef<HTMLVideoElement>(null),aux=useRef<HTMLVideoElement>(null)
 const [swap,flip]=useState(false),[failed,fail]=useState(false)
 const [running,toggle]=useState(()=>!matchMedia('(prefers-reduced-motion: reduce)').matches)
 const [visible,view]=useState(false),[ready,load]=useState(false)
 const [at,set]=useState(frameOf(id))
 const {gripper,picks}=signal[id],max=gripper.length-1
 const x=(n:number)=>600*n/max
 const pending=useRef<number|null>(null)
 useImperativeHandle(ref,()=>n=>{
  if(ready)jump(n)
  else {pending.current=n;toggle(false)}
  const rect=video.current!.parentElement!.getBoundingClientRect()
  if(rect.top<74||rect.bottom>innerHeight)video.current!.parentElement!.scrollIntoView({block:'center'})
 })
 const trace=useMemo(()=>gripper.map((g,i)=>(i?'L':'M')+x(i).toFixed(1)+' '+(4+30*(1-g)).toFixed(1)).join(' '),[gripper,max])
 function jump(n:number){
  toggle(false)
  for(const v of [video.current!,aux.current!]){v.pause();v.currentTime=(n+.1)/30}
  set(n)
 }
 useEffect(()=>{
  const a=video.current!,b=aux.current!
  let inside=false,started=false
  const sync=()=>view(inside&&!document.hidden)
  const io=new IntersectionObserver(([e])=>{inside=e.isIntersecting;sync()})
  const pref=matchMedia('(prefers-reduced-motion: reduce)')
  const stop=()=>{if(pref.matches)toggle(false)}
  function start(){
   if(started||a.readyState<1||b.readyState<1)return
   started=true
   const frame=pending.current??frameOf(id)
   a.currentTime=b.currentTime=(frame+.1)/30
   set(frame)
   load(true)
  }
  io.observe(a);document.addEventListener('visibilitychange',sync);pref.addEventListener('change',stop)
  for(const v of [a,b])v.addEventListener('loadedmetadata',start)
  start()
  return ()=>{io.disconnect();document.removeEventListener('visibilitychange',sync);pref.removeEventListener('change',stop)
   for(const v of [a,b])v.removeEventListener('loadedmetadata',start)}
 },[id])
 useEffect(()=>{
  if(!running||!visible||!ready||failed)return
  const a=video.current!,b=aux.current!
  let stop=false,frame=0
  function tick(){
   if(stop)return
   set(Math.min(max,Math.floor(a.currentTime*30)))
   if(!b.seeking&&Math.abs(b.currentTime-a.currentTime)>.055)b.currentTime=a.currentTime
   frame=requestAnimationFrame(tick)
  }
  Promise.all([a.play(),b.play()]).then(tick).catch(()=>{if(!stop)toggle(false)})
  return ()=>{stop=true;cancelAnimationFrame(frame);a.pause();b.pause()}
 },[running,visible,ready,failed,max])
 const camera=swap?'Global':'Wrist'
 const index=swap?0:1
 const link='/?station&set=ur5&episode='+id+'&labels&frame='+at
 return <div className="ev-view">
  <div className="ev-footage" data-swap={swap}>
   {[1,0].map(i=><video key={i} ref={i?video:aux} src={'/assets/field-ur5-'+id+'-'+i+'.mp4'} onError={()=>fail(true)}
    muted playsInline loop preload="auto" aria-label={'UR5 episode '+id+(i?' wrist':' global')+' camera'} className={i===index?'ev-main':'ev-inset'}/>)}
   <span className="ev-feed"><i/>{camera} camera</span>
   <button className="ev-swap" aria-label={'Switch to '+(swap?'wrist':'global')+' camera'} onClick={()=>flip(!swap)}>
    <span>{swap?'Wrist':'Global'} <MoveDiagonal2 size={13}/></span>
   </button>
   <div className="ev-time">UR5 &nbsp; / &nbsp; EP {id} <em/> F{zero(at)}</div>
   {failed&&<div className="ev-error">Camera unavailable. <a href={link}>Open the recorded data</a></div>}
  </div>
  <div className="ev-deck">
   <button className="ev-toggle" aria-label={running?'Pause recording':'Play recording'} disabled={!ready||failed} onClick={()=>toggle(!running)}>
    {running?<Pause size={15} fill="currentColor"/>:<Play size={15} fill="currentColor"/>}
   </button>
   <div className="ev-wave">
    <svg viewBox="0 0 600 38" preserveAspectRatio="none" aria-hidden="true">
     {[4,19,34].map(h=><path key={h} d={'M0 '+h+'h600'} stroke="#39534d" strokeDasharray="2 4"/>)}
     {picks.map((p,i)=><rect key={i} x={x(p.close)} width={x(p.open-p.close)} height={38} fill="#294e43"/>)}
     <path d={trace} stroke="#9ce6bc" strokeWidth={1.7} fill="none" vectorEffect="non-scaling-stroke"/>
     <path d={'M'+x(at)+' 0v38'} stroke="white" strokeWidth={2}/>
    </svg>
    <input aria-label="Gripper timeline" type="range" min={0} max={max} disabled={!ready||failed} value={at}
     aria-valuetext={'Frame '+at+' of '+max} onChange={e=>jump(+e.target.value)}/>
   </div>
   <a href={link} title="Inspect the camera and telemetry in the station">{(at/30).toFixed(1)}s <ArrowUpRight size={14}/></a>
  </div>
 </div>
}

function VoiceClip(){
 const box=useRef<HTMLDialogElement>(null),movie=useRef<HTMLVideoElement>(null)
 return <>
  <button className="ev-voice" onClick={()=>{box.current!.showModal();void movie.current!.play().catch(()=>{})}}>
   <AudioLines size={18}/> Hear the review <span>0:23</span>
  </button>
  <dialog className="ev-dialog" ref={box} aria-label="Recorded Sarvam voice review" onClose={()=>movie.current?.pause()}
   onClick={e=>{if(e.target===box.current)box.current.close()}}>
   <div><header>Sarvam voice review <button aria-label="Close video" onClick={()=>box.current!.close()}><X size={20}/></button></header>
    <video src="/operator/review20.mp4" ref={movie} controls playsInline preload="none" aria-label="Captioned review of episode 20"/>
    <p>Bulbul voices the test question. Samvaad responds to the spoken evidence. The original UR5 recording was silent.</p>
   </div>
  </dialog>
 </>
}

export function EvidenceHero(){
 const [id,pick]=useState<14|20>(20),[prior,show]=useState(false)
 const [stage,select]=useState<Stage>('105B')
 const seek=useRef<(n:number)=>void>(null)
 const disputed=id===20
 const active=prior?(disputed?19:13):id
 return <div className="ev-intro">
  <div className="ev-title">
   <h1>Fix the label. <span>Keep the motion.</span></h1>
   <p>One word put 522 frames of robot motion on hold. Check the cameras, correct the instruction and see how the decision changed policy training.</p>
  </div>
  <section id="sarvam" aria-labelledby="sarvam-title">
  <SarvamStages stage={stage} select={s=>{select(s);show(false)}}/>
  <article className="ev-case" aria-label="Interactive robot demonstration review">
   <Footage key={active} id={active} ref={seek}/>
   <div className="ev-decision" id="sv-output">
    <div className="ev-row"><span className="ev-micro"><ScanLine size={16}/> {stageTitle[stage]}</span>
     <div className="ev-tabs" role="group" aria-label="Choose a pick">{([20,14] as const).map(n=>
      <button key={n} aria-pressed={id===n} onClick={()=>{pick(n);show(false)}}>Ep {n}</button>)}</div>
    </div>
    {stage==='Clef'?<Vision id={id} jump={n=>seek.current?.(n)}/>:
     stage==='Mayura'?<Translation id={id}/>:
     stage==='Samvaad'?<Voice id={id}/>:<>
    <div className="ev-quote">
     <span>Sarvam 105B · Saved proposal</span>
     <h3>“{!disputed&&'Place the blue cube and '}<button data-supported={!disputed} aria-pressed={prior} aria-label="Check evidence for return" onClick={()=>show(!prior)}>{disputed?'Return':'return'}</button> the red cylinder{disputed?' and place the blue cube into':' to'} the storage box.”</h3>
    </div>
    <div aria-live="polite" className="ev-reason" data-ok={!disputed}>
     <b><i/>{disputed?'Missing evidence':'Earlier grip confirmed'}</b>
     <p>{disputed?'The cylinder moved, but episode 19 shows no earlier grip. We tested keeping the movement with a simpler instruction, “place.”':'The arm gripped red in episode 13. After the cylinder moved, the arm picked it up again. “Return” fits here.'}</p>
    </div>
    <div className="ev-choices">
     <button aria-pressed={prior} onClick={()=>show(!prior)}><Rewind size={15}/>{prior?'Back to episode '+id:'Check episode '+(id-1)}</button>
     {disputed?<VoiceClip/>:<a href="/studio?example=14">Try voice review <ArrowUpRight size={15}/></a>}
    </div>
    </>}
    <a className="ev-open" href={disputed?'/run':'/studio?example=14'}>{disputed?'Run training comparison':'Review this recovery'}<ArrowRight size={19}/></a>
   </div>
  </article>
  <div className="ev-source"><span>Gripper position · 30 Hz · <a href={src}>EvntCN UR5</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></span><a href="/studio?new=1">Train on your own dataset <ArrowUpRight size={14}/></a><a href="#benchmarks">See the training results <ChevronDown size={14}/></a></div>
  </section>
 </div>
}

function csv(){
 const url=URL.createObjectURL(new Blob([studyCSV],{type:'text/csv'}))
 const a=document.createElement('a')
 a.href=url;a.download='Kinetic-UR5-80-comparisons.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
export function HoldStudy({full}:{full:boolean}){
 const [id,select]=useState(()=>trials.find(t=>String(t.episode)===new URLSearchParams(location.search).get('hold'))?.episode??20)
 const [seed,choose]=useState(0)
 const detail=useRef<HTMLDivElement>(null)
 function inspect(n:number){
  select(n)
  if(matchMedia('(max-width: 820px)').matches)detail.current?.scrollIntoView({block:'nearest'})
 }
 const r=trials.find(row=>row.episode===id)!
 const selected=r.scores[seed]
 const target=full?'/studio?example='+id:'/?station&set=ur5&episode='+id+'&labels'
 const steps=study.seeds.length
 const step=(n:number)=>select(trials[(trials.indexOf(r)+trials.length+n)%trials.length].episode)
 return <section className="ev-study" id="benchmarks">
  <div className="ev-stats">{[[num(totals.episodes+aggregate.episodes),'robot episodes'],[num(totals.frames+aggregate.frames),'recorded frames'],[samples.length+aloha.length,'public datasets'],[totalTests+aggregate.n,'training comparisons']].map(([v,k])=>
     <div key={k}><b>{v}</b><span>{k}</span></div>)}</div>
  <div className="ev-kicker">Policy benchmark &nbsp; / &nbsp; UR5</div>
  <h2>Which clips are worth keeping?</h2>
  <p className="ev-lede">We held out eight flagged episodes, then added one back at a time. Each row shows the change in action prediction error on {num(study.validationFrames)} validation frames, averaged across ten seeds. Lower is better.</p>
  <div className="ev-experiment">
   <div className="ev-list">
    <div className="ev-columns"><span>Episode</span><span>Reason for hold</span><span>Error change</span></div>
    {trials.map(t=><button key={t.episode} aria-pressed={id===t.episode} onClick={()=>inspect(t.episode)}>
     <span>{zero(t.episode)}</span><span>{t.reason.split(' ·')[0]}</span>
     <span data-better={t.change<0}>{t.change<0?'−':'+'}{Math.abs(t.change).toFixed(2)}%</span></button>)}
   </div>
   <div ref={detail} className="ev-detail">
    <div className="ev-row"><div className="ev-micro">Episode {id} &nbsp; / &nbsp; +{r.restored} frames</div>
     <div className="ev-next"><button aria-label="Previous hold" onClick={()=>step(-1)}><ChevronLeft size={17}/></button><button aria-label="Next hold" onClick={()=>step(1)}><ChevronRight size={17}/></button></div></div>
    <div aria-live="polite" className="ev-outcome"><b>{r.better} of {steps}</b> runs improved<br/><span>Mean error was {label(r.change)} after restoration.</span></div>
    <div><div className="ev-key"><span>Training seed</span><span>↓ Lower error</span><span>↑ Higher</span></div>
    <div className="ev-bars" role="group" aria-label="Change in error by seed">{r.scores.map((s,i)=>
     <button key={s.seed} aria-label={'Seed '+s.seed+', '+label(s.change)} aria-pressed={i===seed} onClick={()=>choose(i)}
      onMouseEnter={()=>choose(i)} onFocus={()=>choose(i)}>
      <span className="ev-bar"><i data-down={s.change<0} style={{height:Math.max(2,Math.min(50,Math.abs(s.change)*17))+'%'}}/></span>
      {s.seed}
     </button>)}</div>
    </div>
    <div className="ev-seed">Seed {selected.seed} &nbsp; {selected.base.toFixed(5)} → {selected.score.toFixed(5)} <b>{label(selected.change)}</b></div>
    <div className="ev-actions"><a className="ev-inspect" href={target}>Inspect episode {id} <ArrowUpRight size={16}/></a>{full&&(id===20||id===50)&&<a className="ev-inspect" href={'/run?episode='+id}>Train on device <ArrowRight size={16}/></a>}</div>
   </div>
  </div>
  <div className="ev-control">
   <h3>Unfiltered training won {controlWins} of {totalTests} comparisons.</h3>
   <p>On this UR5 split, holding eight clips and trimming repeats raised mean error from {all.toFixed(6)} to {held.toFixed(6)}. A questionable label is a reason to review a clip before discarding useful motion. Physical task success remains untested.</p>
  </div>
  <details className="ev-facts"><summary>How to read these results <ChevronDown size={18}/></summary>
   <p>Lower normalized mean absolute action error is better. Each row compares adding one episode back against the same eight holds. Both curated runs trim repeated commands after 0.5 seconds. The unfiltered control keeps all 16,570 training frames. The signs show change relative to the held version.</p>
   <p>We used six epochs and seeds 42–51. The unfiltered policy trains on 27 source recordings. Seven other recordings supply validation. These are paired comparisons on one split with reused controls. They measure action prediction. Physical task success is untested. Changing label text alone cannot change a state-based policy. A human must review the motion before changing its training status.</p>
   <div className="ev-raw">{[['Unfiltered',all],['Eight holds',held],['Restore '+id,r.average]].map(([k,v])=><div key={k}>{k}<b>{Number(v).toFixed(6)}</b></div>)}</div>
  </details>
  <details className="ev-facts" id="robots"><summary>Does the same decision work across robots? <ChevronDown size={18}/></summary>
   <p>We tested one simple rule in Cloud fit. After trimming repeats, we removed episode 0 from each dataset and trained again. Error fell on the UR5 and rose slightly on the SO-101. The two episode IDs refer to different movements.</p>
   <div className="ev-raw"><div>UR5 · 4,043 validation frames<b>0.10507 → 0.10303</b></div><div>SO-101 · 4,049 validation frames<b>0.06905 → 0.06912</b></div></div>
   <p>One seed (42), six epochs. Each dataset kept its own validation split. Compare scores within each robot. <a href={git+'/blob/main/docs/hosted-results.md'}>Reproduce the cloud runs ↗</a></p>
  </details>
  <div className="ev-resources"><button onClick={csv}><Download size={16}/> Download all 80 results</button><a href={git+'/blob/main/studio/reference/HOLDS.md'}>Reproduce in Python <ArrowUpRight size={16}/></a><a href="#aloha">ALOHA study <ChevronDown size={16}/></a><a href="#field-results">Vision and label tests <ChevronDown size={16}/></a></div>
 </section>
}
