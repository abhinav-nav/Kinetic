import {useEffect,useRef,useState} from 'react'
import {ArrowDown,ArrowUpRight,ArrowRight,Menu,X} from 'lucide-react'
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
 const [at,seek]=useState(cases[0].at as number)
 const [result,report]=useState<ReturnType<typeof measure>>()
 const example=cases[current]
 useEffect(()=>{
  const ctx=ref.current?.getContext('2d')
  if(ctx)draw(ctx,example.scene,at,task)
 },[at,example])
 useEffect(()=>{
  const watcher=new IntersectionObserver(entries=>{
   if(!entries[0].isIntersecting)return
   watcher.disconnect()
   report(measure(current))
  },{rootMargin:'200px'})
  watcher.observe(ref.current!)
  return ()=>watcher.disconnect()
 },[current])
 const ready=result?.i===current?result:null
 return <div className="study">
   <figure>
    <canvas ref={ref} width="960" height="540" role="img" aria-label={example.label+' simulation at '+time(at)}/>
    <figcaption>
     <span>{time(at)}</span><input aria-label="Example time" type="range" min={0} max={6000} step={100} value={at}
      aria-valuetext={time(at)} onChange={e=>seek(+e.target.value)}/><span>6.00s</span>
    </figcaption>
    <div className="study-jump"><button onClick={()=>seek(example.at)} aria-pressed={at===example.at}>{ready?.held?'See incident':'See placement'}</button>
    <button onClick={()=>seek(6000)} aria-pressed={at===6000}>See final frame</button></div>
   </figure>
   <section>
    <span className="micro">Simulated transfers &nbsp; / &nbsp; 10 Hz</span>
    <h3>“Move red into blue.”</h3>
    <div className="study-switch" aria-label="Choose demonstration">{cases.map(({label,at},i)=><button key={label} aria-pressed={i===current} onClick={()=>{pick(i);seek(at)}}>Take 0{i+1}</button>)}</div>
    {ready?<div aria-live="polite" className="study-result">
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
    <a href="/?station=trajectories&example=1">Trajectory demo <ArrowUpRight/></a>
    <a href="/?sample">Sample review <ArrowUpRight/></a>
   </nav>
   <a className="launch" href="/?station">Open station <ArrowUpRight/></a>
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
    <a className="down" href="#method" aria-label="Explore the method"><ArrowDown/></a>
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
