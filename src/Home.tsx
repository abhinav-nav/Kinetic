import {AlohaStudy} from './AlohaStudy.tsx'
import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,ArrowRight,Menu,X,Play,Pause,Download,ArrowDown,ScanEye,TextCursorInput,MessagesSquare,Layers,Network,FileScan,Languages} from 'lucide-react'
import {GripStudy} from './GripStudy.tsx'
import {GripPlayer} from './GripPlayer.tsx'
import {Forecast} from './Forecast.tsx'
import {Brand} from './Brand.tsx'
import {RecoveryPreview} from './RecoveryPreview.tsx'
import {Orbit} from './Orbit.tsx'
import {loadField,boundaries,type FieldResult} from './field.ts'
import {EvidenceHero,HoldStudy} from './Evidence.tsx'
import {totals} from './homeStudy.ts'
import './home.css'
import './front.css'
import './sarvamStages.css'

const cases=[32,27,34]
function Demonstration(){
 const ref=useRef<HTMLVideoElement>(null)
 const [current,pick]=useState(0)
 const [running,run]=useState(()=>!matchMedia('(prefers-reduced-motion: reduce)').matches)
 const [at,seek]=useState(0),[visible,see]=useState(false),[end,ended]=useState(false)
 const [data,set]=useState<FieldResult>(),[error,fail]=useState('')
 const n=cases[current],ep=data?.report.episodes[n]
 const edge=ep?.issues.filter(x=>x.kind==='idle_edge').at(-1)
 const last=(ep?.frameCount??1)-1
 const fps=data?.field.pack.fps??30
 const time=(i:number)=>(i/fps).toFixed(2)+'s'
 const point=edge?(edge.startFrame===0?edge.endFrame:edge.startFrame):last
 const cut=ep&&boundaries(ep)
 const src='/assets/field-so101-'+n+'-0.mp4'
 function toggleTransfers(){
  if(!running){
   const video=ref.current!,rect=video.getBoundingClientRect()
   // Keyboard seeking or jumping to this section can leave an ongoing smooth scroll.
   // Keep explicit playback visible without moving an already visible video.
   if(rect.top<80||rect.bottom>innerHeight)video.scrollIntoView({block:'center',behavior:'instant'})
   else window.scrollTo({top:scrollY,behavior:'instant'})
   if(at===last)choose(current)
  }
  run(!running)
 }
 function go(t:number){run(false);ended(false);seek(t);ref.current!.currentTime=(t+.1)/fps}
 function choose(i:number){pick(i);seek(0);ended(false);if(i===current)ref.current!.currentTime=0}
 useEffect(()=>{
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  let inView=false,requested=false,active=true
  const update=()=>see(inView&&!document.hidden)
  const observer=new IntersectionObserver(([e])=>{
   inView=e.intersectionRatio>=.34;update()
   if(inView&&!requested){
    requested=true
    loadField('so101').then(d=>{if(active)set(d)}).catch(()=>{if(active)fail('Recording index unavailable. Reload to retry.')})
   }
  },{threshold:[0,.34]})
  observer.observe(ref.current!)
  const pause=()=>{if(reduce.matches)run(false)}
  reduce.addEventListener('change',pause)
  document.addEventListener('visibilitychange',update)
  return ()=>{active=false;observer.disconnect();document.removeEventListener('visibilitychange',update);reduce.removeEventListener('change',pause)}
 },[])
 useEffect(()=>{
  const v=ref.current!
  if(!visible||!running||!ep){v.pause();return}
  if(end){
   const timer=setTimeout(()=>{pick((current+1)%cases.length);seek(0);ended(false)},1350)
   return ()=>clearTimeout(timer)
  }
  let active=true,handle=0
  const tick=()=>{if(active){seek(Math.min(last,Math.floor(v.currentTime*fps)));handle=requestAnimationFrame(tick)}}
  v.play().then(tick).catch(()=>{if(active)run(false)})
  return ()=>{active=false;cancelAnimationFrame(handle);v.pause()}
 },[ep,visible,running,current,end,fps,last])
 return <div className="study">
   <figure>
    <div className="study-screen">
     <video ref={ref} src={src} muted playsInline preload="metadata" aria-label={'SO-101 episode '+n}
       onEnded={()=>{ended(true);seek(last)}} onError={()=>{fail('Camera unavailable. Open the trace to inspect the robot log.');run(false)}}/>
     <span>SO-101 &nbsp; / &nbsp; Episode {n} {ep&&at===last?' · Final frame':edge&&at>=edge.startFrame&&at<=edge.endFrame?' · Stationary':''}</span>
    </div>
    <figcaption>
     <button className="study-play" onClick={toggleTransfers} aria-label={running?'Pause transfers':'Play transfers'}>{running?<Pause/>:<Play/>}</button>
     <span>{time(at)}</span><input aria-label="Example time" type="range" min={0} max={last} value={at} disabled={!ep}
      aria-valuetext={time(at)} onPointerDown={()=>run(false)} onChange={e=>go(+e.target.value)}/><span>{time(last)}</span>
    </figcaption>
    <div className="study-jump"><button disabled={!ep} onClick={()=>go(edge?point:0)}>{edge?'See motion boundary':'Back to start'}</button>
    <button disabled={!ep} onClick={()=>go(last)} aria-pressed={at===last}>See final frame</button></div>
   </figure>
   <section>
    <span className="micro">SO-101 &nbsp; / &nbsp; 30 Hz &nbsp; / &nbsp; Fixed camera</span>
    <h3>“Place the cube in the box.”</h3>
    <div className="study-switch" aria-label="Choose demonstration">{cases.map((id,i)=><button key={id} aria-pressed={i===current} onClick={()=>choose(i)}>Take 0{i+1}</button>)}</div>
    {error?<p role="alert">{error}</p>:ep&&cut?<div aria-live={running?'off':'polite'} className="study-result">
     <div><span>Recorded frames</span><b>{ep.frameCount}</b></div>
     <div><span>Suggested range</span><b>F{cut.a} – {cut.b-1}</b></div>
     <p>{edge?('The commands and joint positions stay unchanged for '+time(edge.endFrame-edge.startFrame)+' at the '+(edge.startFrame===0?'start':'end')+'. Check whether the pause is intentional.'):'No long pause at either end. Keep the full sequence for review.'}</p>
    </div>:<p role="status">Checking motion…</p>}
    <a className="text-link" href={'/?station&set=so101&episode='+n}>Inspect full trace <ArrowUpRight/></a>
    <small className="study-credit">Resized from <a href="https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset">Z0217 on Hugging Face</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></small>
   </section>
 </div>
}

const hosted=import.meta.env.MODE==='web'
const studio=hosted&&['yes','browser'].includes(document.documentElement.dataset.studio??'')
const full=hosted&&document.documentElement.dataset.operator==='yes'
const intake='/?station=import'
const example='/?station&set=ur5&episode=16&labels'
const sections=['Overview','Sarvam','Benchmarks','Method']
function Top(){
 const [menu,toggle]=useState(false)
 const [current,set]=useState('Overview')
 const button=useRef<HTMLButtonElement>(null)
 useEffect(()=>{
  function onScroll(){
   const name=scrollY<4?'Overview':sections.findLast(k=>document.getElementById(k.toLowerCase())!.getBoundingClientRect().top<=Math.min(200,innerHeight*.32))
   set(name??'Overview')
  }
  onScroll()
  const hash=location.hash.slice(1)
  if(hash)document.getElementById(hash)?.scrollIntoView()
  window.addEventListener('scroll',onScroll,{passive:true})
  return ()=>window.removeEventListener('scroll',onScroll)
 },[])
 return <header className="home-top" onKeyDown={e=>{if(menu&&e.key==='Escape'){toggle(false);button.current?.focus()}}}>
   <a href="#overview" className="home-logo" onClick={()=>toggle(false)} aria-label="Kinetic home"><Brand/></a>
   <nav aria-label="Main" id="home-nav" className={menu?'shown':''} onClick={()=>toggle(false)}>
    {sections.map(k=><a key={k} href={'#'+k.toLowerCase()} aria-current={current===k?'location':undefined}>{k}</a>)}
    {full&&<a href="/demo">Demo · 90s</a>}
    {full?<a href="https://github.com/abhinav-nav/Kinetic">GitHub <ArrowUpRight/></a>:<a href="/?station=projects">Projects</a>}
    {full?null:<a href="/?station&set=ur5">Trajectory audit <ArrowUpRight/></a>}
   </nav>
   {studio?<a className="login" href={full?"/studio":"/train"}>{full?"Open Studio":"Train a policy"} <ArrowUpRight/></a>:hosted?<a className="login" href={intake}>Open my data <ArrowUpRight/></a>:document.documentElement.dataset.edition==='review'?<a className="login" href="/?sample">Sample review <ArrowUpRight/></a>:<a className="login" href="/?station=workspace">Log in <ArrowUpRight/></a>}
   <button className="home-menu" ref={button} onClick={()=>toggle(!menu)} aria-label={menu?'Close menu':'Open menu'} aria-controls="home-nav" aria-expanded={menu}>{menu?<X/>:<Menu/>}</button>
 </header>
}


const stack=[
 {name:'Clef',icon:ScanEye,tone:'ember',role:'Identify the object between the gripper fingers. Compare tabletop positions across a recording cut.'},
 {name:'Sarvam 105B',icon:TextCursorInput,tone:'coral',role:'Write an instruction for the actions in this segment. Kinetic preserves constraints from the source task.'},
 {name:'105B Conversations',icon:MessagesSquare,tone:'berry',role:'Retry malformed instructions, incorrect color sequences and missing return actions.'},
 {name:'Sarvam Prism',icon:Layers,tone:'violet',role:'Check the object order and destination against the evidence. Kinetic also checks the sequence with code.'},
 {name:'EmbeddingGemma 2',icon:Network,tone:'indigo',role:'Find similar instructions in other recordings so a reviewer can compare examples.'},
 {name:'Document AI',icon:FileScan,tone:'blue',href:'/review',role:'Read a procedure from a PDF or photo. Compare its pick order with the wrist camera.'},
 {name:'Mayura',icon:Languages,tone:'teal',href:'/review#correction',role:'Translate an operator correction from ten Indian languages. Check the revised label before training.'}
]
function Sarvam(){
 return <section id={full?"sarvam-tools":"sarvam"} className="section-block sv-details">
  <div className="section-id"><span>01</span> Recovery mining</div>
  <h2>{full?'From a grip to a training label':'Powered by Sarvam'}</h2>
  <p className="lead">The task mentions two objects, but the robot picks up only the blue cube in episode 16. Scrub the recording to see which actions belong to the return.</p>
  <div className="sv-grid">
   <div>
    <GripPlayer href={example}/>
    <span className="micro">Proposed label &nbsp; / &nbsp; Episode 16</span>
    <p>“Return the blue cube to the box. Leave all other objects outside the box.”</p>
    <a className="text-link" href={example}>Inspect this recovery <ArrowUpRight/></a>
    {full&&<div className="ev-voicebox"><span className="micro">Voice Agents · Samvaad</span><h3>Ask what the camera can prove.</h3>
      <p>Listen to a Bulbul sample, then ask Samvaad to draft a label. Check the earlier grip before accepting it.</p>
      <a className="text-link" href="/studio?example=14">Try voice review <ArrowUpRight/></a></div>}
   </div>
   <div className="sv-stack" id="sarvam-stack">
    <span className="micro">From observation to instruction</span>
    {stack.filter(item=>full||!item.href).map(({name,icon:Icon,role,tone,href})=>
     <div key={name} data-tone={tone}>
      <span className="sv-symbol" aria-hidden="true"><Icon size={21} strokeWidth={1.85}/></span>
      <div><h3>{href?<a href={href}>{name} <ArrowUpRight size={18}/></a>:name}</h3><p>{role}</p></div>
     </div>)}
   </div>
  </div>
  {full&&<div className="sv-tools">
   <a href="/review#spoken"><b>Dictate ↗</b><span>Turn a spoken correction into a label and compare it with the transcript.</span></a>
   <a href="/review#voice"><b>Voice Agents ↗</b><span>Ask which earlier grip would justify calling a pick a recovery.</span></a>
   <a href="/review#studio"><b>Content Studio ↗</b><span>Watch a Hindi review of two wrist frames or dub a note for a teammate.</span></a>
   <a href="/cloud#cowork"><b>Cowork ↗</b><span>Compare policy errors and choose the next action channel to inspect.</span></a>
  </div>}
  <a className="text-link" href="#grip-study">Compare training selections <ArrowDown/></a>
  {full?<p className="limitations sv-speech">Reference clips use saved Sarvam results. Live calls require an explicit action and share selected inputs with the provider. Try the limited shared trial or connect your own account in Studio. <a href="https://github.com/abhinav-nav/Kinetic/blob/main/docs/review-tools.md">See how we tested voice, vision and language.</a></p>:hosted?<p className="limitations sv-speech">The three datasets include saved Sarvam predictions. Bring your own logs for a private motion audit. For compatible recordings, <a href="/?station=import#labeler">generate new labels</a> with your own Sarvam account in the desktop tool. Your files stay in the browser while you review them.</p>:<p className="limitations sv-speech">Recording a new task? <a href="/?station=capture">Capture</a> also supports Saaras v4 for speech, Mayura for translation and Bulbul v4 Flash for spoken feedback. The reference recordings were processed without speech.</p>}
 </section>
}

async function downloadBenchmark(){
 const {default:bench}=await import('./mining-bench.json')
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([JSON.stringify(bench,null,2)],{type:'application/json'}))
 a.download='Kinetic-semantic-benchmark.json'
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function ReturnExample(){
 const panel=useRef<HTMLElement>(null)
 const [show,reveal]=useState(false)
 useEffect(()=>{
  const observer=new IntersectionObserver(([entry])=>{
   if(entry.isIntersecting){reveal(true);observer.disconnect()}
  },{rootMargin:'300px'})
  observer.observe(panel.current!)
  return ()=>observer.disconnect()
 },[])
 return <article ref={panel} className="return-story">
  <div>
   <span className="micro">UR5 · Withheld from training</span>
   <h3>What justifies the word “return”?</h3>
   <p>Sarvam 105B proposed “Return the red cylinder to the storage box.” Prism marked the color and destination as supported. The wrist camera shows the robot handling a blue cube in the earlier segment. There’s no recorded earlier grip on the red cylinder.</p>
   <p>Kinetic withheld five instructions where the word “return” lacked a matching earlier grip.</p>
   <a className="text-link" href="/?station&set=ur5&episode=43&labels&queue=returns">Inspect the five conflicts <ArrowUpRight/></a>
  </div>
  <div className="return-pair">{([[42,169,'Blue cube'],[43,128,'Red cylinder']] as const).map(([id,f,object])=>
   <a key={id} href={'/?station&set=ur5&episode='+id+'&labels'} aria-label={'Inspect '+object+' at wrist frame '+f}>
    <video muted playsInline preload="auto" src={show?'/assets/field-ur5-'+id+'-1.mp4':undefined} onLoadedMetadata={e=>e.currentTarget.currentTime=(f+.1)/30}/>
    <span className="micro">Ep {id} · F{f}</span>{object}
   </a>)}</div>
 </article>
}

function Benchmarks(){
 return <section id="field-results" className="section-block">
  <div className="section-id"><span>04</span> Vision and label benchmarks</div>
  <h2>From {totals.episodes} episodes to {totals.labels} labels for review</h2>
  <div className="numbers">
   <div><strong>{totals.correct} <i>/</i> {totals.crops}</strong><p>Wrist frames where Clef matched the visual reference for red or blue. A pixel color rule matched 175.</p></div>
   <div><strong>17 <i>/</i> 19</strong><p>Tagged UR5 cuts where Clef flagged displacement. It also flagged 2 of 15 continuous controls. A pixel rule flagged 14 cuts and 3 controls.</p></div>
  </div>
  <p className="limitations">Kinetic found 9 possible recoveries. One had a single-frame gripper pulse and was withheld. These checks use selected frames and known recording boundaries. A reviewer still needs to verify the action and outcome.</p>
  <ReturnExample/>
  <p className="limitations">In a separate stress test, Prism rejected {totals.rejected} of {totals.swapped} instructions with deliberately swapped colors. Those examples reuse recorded actions. They measure a specific failure mode.</p>
  <div className="bench-links"><button className="text-link" onClick={()=>void downloadBenchmark()}>Download benchmark data <Download/></button>
   <a href="#forecast" className="text-link">See training check <ArrowDown/></a>
  </div>
  <div className="numbers">
   <div><strong>48 <i>/</i> 50</strong><p>SO-101 episodes begin or end with at least half a second of identical commands and joint readings.</p></div>
   <div><strong>53 <i>→</i> 34</strong><p>UR5 episodes trace back to 34 recordings. Keep segments from the same run together when splitting the dataset.</p></div>
  </div>
  <p className="limitations">Kinetic checked 61,392 rows from <a href="https://huggingface.co/datasets/lsalomme/so101-d1v1-cube-pick-place">Luc Salommez</a>, <a href="https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset">Z0217</a> and <a href="https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj">EvntCN</a>. These counts describe the recordings. Task success still needs human review.</p>
  <a className="text-link" href="/?station&set=ur5">Inspect the UR5 data <ArrowUpRight/></a>
 </section>
}

const paths=hosted?[
 ['Training exports','Check saved Sarvam proposals against the footage. Confirm a label and download the actions, masks and evidence.',example],
 ['Your own recordings','Inspect a CSV or JSONL robot log, or open a prepared LeRobot folder. Files are processed in your browser.',intake],
 ['Trajectory audit','Export the timing gaps, missing frames and abrupt changes in a robot log.','/?station=trajectories']
]:[
 ['Training exports','Check Sarvam’s proposals against the footage. Export the full motion and mask each action chunk to the grip that matches its verb and object.',example],
 ['Trajectory audit','Find missing frames, time gaps and sudden changes in robot actions. Load a CSV or JSONL file and export the flagged intervals.','/?station=trajectories'],
 ['Demonstration review','Sarvam turns an operator’s words into a task. Kinetic checks both objects against it, frame by frame, on a fixed tabletop.','/?station=capture'],
 ['Recorder alignment','Match a captured incident to its original robot episode. Inspect the timing error before using the frame numbers.','/?station=recorder']
]
export default function Home(){
 return <div id="overview" className={full?"kh ev-home":"kh"}>
  <Top/>
  <main>
   {full?<EvidenceHero/>:<section className="hero">
    <a href="#sarvam" className="sv-badge"><i/>Powered by <b>Sarvam</b><ArrowDown/></a>
    <h1>{studio?'From robot data to a trained policy':'Quality control for robot data'}</h1>
    <p>{studio?'Review demonstrations, train on recorded actions and compare held-out errors.':'Find recovery attempts, review task labels and export training data.'}</p>
    <div className="hero-links">
     {studio?<a className="launch try" href={full?"/studio":"/train"}>{full?"Open Studio":"Train a policy"} <ArrowUpRight/></a>:<a className="launch try" href={example}>Try product <ArrowUpRight/></a>}
     <a className="web-import-cta" href={full?'/review?episode=14#voice':studio?example:intake}>{full?'Try voice review':studio?'Review a recording':'Analyze my own data'} <ArrowUpRight/></a>
    </div>
    <RecoveryPreview href={example}/>
   </section>}
   <div className="page-width">
    <Sarvam/>
    <HoldStudy full={full}/>
    <AlohaStudy/>
    <section id="method" className="section-block">
     <div className="section-id"><span>02</span> Method</div>
     <h2>Which take should a robot learn from?</h2>
     <p className="lead">Three recorded transfers, one task. Compare the camera footage with the joint readings to decide where each training sequence should start and end.</p>
     <Demonstration/>
    </section>
    <section className="section-block" id="station">
     <div className="section-id"><span>03</span> Inside the station</div>
     {full&&<a className="path" href="/studio"><h3>Bring your own data</h3><p>Map your robot’s channels, attach recordings, review episodes and export two trained policies. Start locally without a key.</p><ArrowUpRight/></a>}
     {full&&<a className="path" href="/review"><h3>Correct a label</h3><p>Read an operator brief, correct a label in your language and decide whether the motion belongs in training.</p><ArrowUpRight/></a>}
    {full&&<a className="path" href="/cloud"><h3>Cloud fit</h3><p>Train from a public Hugging Face dataset or a small LeRobot archive. Download both policies and their evaluation.</p><ArrowUpRight/></a>}
    {studio&&<a className="path" href="/train"><h3>{full?"Offline trainer":"Policy Studio"}</h3><p>Train two policies, compare predictions on unseen recordings and download both checkpoints.</p><ArrowUpRight/></a>}
     {paths.filter(([, ,url])=>!full||url!==intake).map(([title,desc,path])=><a className="path" key={path} href={path}>
        <h3>{title}</h3><p>{desc}</p><ArrowUpRight/></a>)}
    </section>
    <Benchmarks/>
    <Forecast/>
    <GripStudy/>
    {full&&<section id="recovery" className="section-block ev-more"><div className="section-id"><span>07</span> Synchronized replay</div><h2>Follow a recovery frame by frame.</h2><RecoveryPreview href={example}/></section>}
    <section className="home-end"><Orbit/><h2>Start a review.</h2><p>Review 153 physical robot episodes. No account, camera or API key needed.</p>
     <a className="launch" href={full?'/studio':'/?station&set=so101'}>{full?'Open Studio':'Open SO-101'} <ArrowRight/></a>
    </section>
   </div>
  </main>
  <footer><a href="#overview" aria-label="Back to top"><Brand/></a>
   <span>Robot data quality</span>{hosted?<a href={intake}>Open my data</a>:<a href="/?sample">Try a sample review</a>}<a href="/?station">Open station <ArrowUpRight/></a>
  </footer>
 </div>
}
