import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,ArrowRight,Menu,X,Play,Pause} from 'lucide-react'
import {Brand} from './Brand.tsx'
import {Orbit} from './Orbit.tsx'
import {loadField,boundaries,type FieldResult} from './field.ts'
import './home.css'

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
     <button className="study-play" onClick={()=>{if(!running&&at===last)choose(current);run(!running)}} aria-label={running?'Pause transfers':'Play transfers'}>{running?<Pause/>:<Play/>}</button>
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

const sections=['Overview','Method','Benchmarks']
function Top(){
 const [menu,toggle]=useState(false)
 const [current,set]=useState('Overview')
 const button=useRef<HTMLButtonElement>(null)
 useEffect(()=>{
  function onScroll(){
   const name=sections.findLast(k=>document.getElementById(k.toLowerCase())!.getBoundingClientRect().top<=innerHeight*.38)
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
    <a href="/?station&set=ur5">Trajectory audit <ArrowUpRight/></a>
   </nav>
   {document.documentElement.dataset.edition==='review'?<a className="login" href="/?sample">Sample review <ArrowUpRight/></a>:<a className="login" href="/?station=workspace">Log in <ArrowUpRight/></a>}
   <button className="home-menu" ref={button} onClick={()=>toggle(!menu)} aria-label={menu?'Close menu':'Open menu'} aria-controls="home-nav" aria-expanded={menu}>{menu?<X/>:<Menu/>}</button>
 </header>
}

function Benchmarks(){
 return <section id="benchmarks" className="section-block">
  <div className="section-id"><span>03</span> Benchmarks</div>
  <h2>What the logs reveal</h2>
  <div className="numbers">
   <div><strong>48 <i>/</i> 50</strong><p>SO-101 episodes begin or end with at least half a second of identical commands and joint readings.</p></div>
   <div><strong>53 <i>→</i> 34</strong><p>UR5 episodes trace back to 34 recordings. Keep segments from the same run together when splitting the dataset.</p></div>
  </div>
  <p className="limitations">Kinetic checked 39,791 rows from <a href="https://huggingface.co/datasets/Z0217/so101-pick-cube-dataset">Z0217</a> and <a href="https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj">EvntCN</a>. These counts describe the recordings. Task success still needs human review.</p>
  <a className="text-link" href="/?station&set=ur5">Inspect the UR5 data <ArrowUpRight/></a>
 </section>
}

const paths=[
 ['Trajectory audit','Find missing frames, time gaps and sudden changes in robot actions. Load a CSV or JSONL file and export the flagged intervals.','trajectories'],
 ['Demonstration review','Sarvam turns an operator’s words into a task. Kinetic checks both objects against it, frame by frame, on a fixed tabletop.','capture'],
 ['Recorder alignment','Match a captured incident to its original robot episode. Inspect the timing error before using the frame numbers.','recorder']
]
export default function Home(){
 return <div id="overview" className="kh">
  <Top/>
  <main>
   <section className="hero">
    <Orbit/>
    <h1>Quality control for robot data</h1>
    <p>Catch errors in demonstrations and action logs before they reach training.</p>
    <a className="launch try" href="/?station">Try product <ArrowUpRight/></a>
   </section>
   <div className="page-width">
    <section id="method" className="section-block">
     <div className="section-id"><span>01</span> Method</div>
     <h2>Which take should a robot learn from?</h2>
     <p className="lead">Three recorded transfers, one task. Compare the camera footage with the joint readings to decide where each training sequence should start and end.</p>
     <Demonstration/>
    </section>
    <section className="section-block" id="station">
     <div className="section-id"><span>02</span> Inside the station</div>
     {paths.map(([title,desc,path])=><a className="path" key={path} href={'/?station='+path}>
        <h3>{title}</h3><p>{desc}</p><ArrowUpRight/></a>)}
    </section>
    <Benchmarks/>
    <section className="home-end"><h2>Make the call.</h2><p>Review 103 physical robot episodes. No account, camera or API key needed.</p>
     <a className="launch" href="/?station&set=so101">Open SO-101 <ArrowRight/></a>
    </section>
   </div>
  </main>
  <footer><a href="#overview" aria-label="Back to top"><Brand/></a>
   <span>Robot data quality</span><a href="/?sample">Try a sample review</a><a href="/?station">Open station <ArrowUpRight/></a>
  </footer>
 </div>
}
