import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,ArrowRight,Menu,X,Play,Pause} from 'lucide-react'
import {Brand} from './Brand.tsx'
import {Orbit} from './Orbit.tsx'
import {draw,simulate,offscreen} from './scene.ts'
import {evaluate,finalFrame} from './engine.ts'
import {continuity} from './continuity.ts'
import {time} from './domain.ts'
import './home.css'

const cases=[
 {scene:'detour',at:3000,label:'Wrong block'},
 {scene:'return',at:5100,label:'Late exit'},
 {scene:'clean',at:4000,label:'Clean transfer'}
] as const
const task={object:'red',bin:'blue'} as const
function measure(i:number){
 const example=cases[i]
 const samples=simulate(offscreen(),example.scene,task)
 const result=evaluate(samples,task,true)
 const issue=continuity(samples,task,result)
 const pass=finalFrame(samples.at(-1)!,task)
 const held=result.status!=='ready'||!!issue
 return {i,samples,pass,held,reason:issue?.reason??result.reason,onset:issue?.at??result.onset}
}

function Demonstration(){
 const ref=useRef<HTMLCanvasElement>(null)
 const [current,pick]=useState(0)
 const [running,run]=useState(()=>!matchMedia('(prefers-reduced-motion: reduce)').matches)
 const [at,seek]=useState<number>(running?0:cases[0].at)
 const [visible,see]=useState(false)
 const cache=useRef(new Map<number,ReturnType<typeof measure>>())
 const [result,report]=useState<ReturnType<typeof measure>>()
 const deadline=useRef(0)
 const example=cases[current]
 function go(t:number){run(false);seek(t)}
 useEffect(()=>{
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  let inView=false
  const update=()=>see(inView&&!document.hidden)
  const observer=new IntersectionObserver(([e])=>{inView=e.intersectionRatio>=.34;update()},{threshold:[0,.34]})
  observer.observe(ref.current!)
  const pause=()=>{if(reduce.matches)run(false)}
  reduce.addEventListener('change',pause)
  document.addEventListener('visibilitychange',update)
  return ()=>{observer.disconnect();document.removeEventListener('visibilitychange',update);reduce.removeEventListener('change',pause)}
 },[])
 useEffect(()=>{
  const ctx=ref.current?.getContext('2d')
  if(ctx)draw(ctx,example.scene,at,task)
 },[at,example])
 useEffect(()=>{
  if(!visible&&running)return
  if(!cache.current.has(current))cache.current.set(current,measure(current))
  report(cache.current.get(current))
 },[current,visible,running])
 useEffect(()=>{
  if(!visible||!running||result?.i!==current){deadline.current=0;return}
  // Keep the 10 Hz clock independent of render time. Display every sample
  // and hold the decisive moment and the final frame for comparison.
  const now=performance.now()
  const dwell=at===6000?1450:at===example.at?1000:100
  deadline.current=dwell>100?now+dwell:Math.max(now+24,deadline.current?deadline.current+dwell:now+dwell)
  const advance=()=>{if(at===6000){pick((current+1)%cases.length);seek(0)}else seek(at+100)}
  const handle=window.setTimeout(advance,deadline.current-now)
  return ()=>clearTimeout(handle)
 },[running,visible,at,example,result,current])
 const ready=result?.i===current?result:null
 return <div className="study">
   <figure>
    <div className="study-screen">
     <canvas ref={ref} width="960" height="540" role="img" aria-label={example.label+' simulation at '+time(at)}/>
     <span>Take 0{current+1} {at===6000?' · Final frame':at===example.at?' · '+example.label:''}</span>
    </div>
    <figcaption>
     <button className="study-play" onClick={()=>run(!running)} aria-label={running?'Pause transfers':'Play transfers'}>{running?<Pause/>:<Play/>}</button>
     <span>{time(at)}</span><input aria-label="Example time" type="range" min={0} max={6000} step={100} value={at}
      aria-valuetext={time(at)} onPointerDown={()=>run(false)} onChange={e=>go(+e.target.value)}/><span>6.00s</span>
    </figcaption>
    <div className="study-jump"><button onClick={()=>go(example.at)} aria-pressed={at===example.at}>{ready?.held?'See incident':'See placement'}</button>
    <button onClick={()=>go(6000)} aria-pressed={at===6000}>See final frame</button></div>
   </figure>
   <section>
    <span className="micro">Simulated transfers &nbsp; / &nbsp; 10 Hz</span>
    <h3>“Move red into blue.”</h3>
    <div className="study-switch" aria-label="Choose demonstration">{cases.map(({label,at},i)=><button key={label} aria-pressed={i===current} onClick={()=>{pick(i);go(at)}}>Take 0{i+1}</button>)}</div>
    {ready?<div aria-live={running?'off':'polite'} className="study-result">
     <div><span>Final frame</span><b>{ready.pass?'Pass':'Hold'}</b></div>
     <div><span>All {ready.samples.length} frames</span><b className={ready.held?'held':''}>{ready.held?'Hold':'Eligible for review'}</b></div>
     <p>{ready.reason}</p>
    </div>:<p role="status">Measuring the motion…</p>}
    <a className="text-link" href={'/?station=replay&scene='+example.scene}>Inspect full trace <ArrowUpRight/></a>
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
    <a href="/?station=trajectories&example=1">Trajectory audit <ArrowUpRight/></a>
   </nav>
   {document.documentElement.dataset.edition==='review'?<a className="login" href="/?sample">Sample review <ArrowUpRight/></a>:<a className="login" href="/?station=workspace">Log in <ArrowUpRight/></a>}
   <button className="home-menu" ref={button} onClick={()=>toggle(!menu)} aria-label={menu?'Close menu':'Open menu'} aria-controls="home-nav" aria-expanded={menu}>{menu?<X/>:<Menu/>}</button>
 </header>
}

type BenchStats={total:number,correct:number,unsafe:number,baselineFalseReady:number}
function Benchmarks(){
 const [stats,set]=useState<BenchStats>()
 useEffect(()=>{fetch('/bench.json').then(r=>r.json()).then(v=>set(v.stats)).catch(()=>{})},[])
 return <section id="benchmarks" className="section-block">
  <div className="section-id"><span>03</span> Benchmarks</div>
  <h2>What an ending misses</h2>
  <div className="numbers">
   {stats&&<><div><strong>{stats.baselineFalseReady} <i>/</i> {stats.unsafe}</strong><p>Invalid takes that passed a check of the final frame alone.</p></div>
   <div><strong>{stats.correct} <i>/</i> {stats.total}</strong><p>Expected motion labels matched by the full trajectory check.</p></div></>}
  </div>
  <p className="limitations">These are controlled simulations of six movements, four tasks and eight camera conditions on a fixed tabletop. Performance on physical stations remains unmeasured.</p>
  <a className="text-link" href="/?station=validation">Explore the test results <ArrowUpRight/></a>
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
     <p className="lead">All three clips end with the red block in the blue bin. Only one follows the instruction from start to finish. Compare the motion with the last frame.</p>
     <Demonstration/>
    </section>
    <section className="section-block" id="station">
     <div className="section-id"><span>02</span> Inside the station</div>
     {paths.map(([title,desc,path])=><a className="path" key={path} href={'/?station='+path}>
        <h3>{title}</h3><p>{desc}</p><ArrowUpRight/></a>)}
    </section>
    <Benchmarks/>
    <section className="home-end"><h2>Make the call.</h2><p>Review three simulated takes. No account, camera or API key needed.</p>
     <a className="launch" href="/?sample">Try a sample review <ArrowRight/></a>
    </section>
   </div>
  </main>
  <footer><a href="#overview" aria-label="Back to top"><Brand/></a>
   <span>Robot data quality</span><a href="/?station">Open station <ArrowUpRight/></a>
  </footer>
 </div>
}
