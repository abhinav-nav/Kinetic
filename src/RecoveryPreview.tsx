import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,Pause,Play} from 'lucide-react'
import excerpt from './recoveryView.json'
import './recoveryPreview.css'

// Extracted from the UR5 manifest and the saved Sarvam run. Tests compare the
// whole trace and every transition with the recording. No inference on page load.
const {close,open,measured,fps,frame,instruction,original}=excerpt
const last=measured.length-1
const x=(n:number)=>n*1000/last
const y=(n:number)=>4+35*(1-n)
const trace=measured.map((value,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(value).toFixed(2)).join(' ')
const target='M0 4 H'+x(close)+' V39 H'+x(open)+' V4 H1000'
const position=(n:number)=>(n+.1)/fps
const read=(v:HTMLVideoElement)=>Math.min(last,Math.floor(v.currentTime*fps))

export function RecoveryPreview({href}:{href:string}){
 const global=useRef<HTMLVideoElement>(null),wrist=useRef<HTMLVideoElement>(null)
 const [at,set]=useState(frame),[ready,loaded]=useState(false),[failed,fail]=useState(false)
 const [intent,play]=useState(()=>!matchMedia('(prefers-reduced-motion: reduce)').matches)
 const [visible,show]=useState(false),[moving,run]=useState(false)
 const active=at>=close&&at<open
 function jump(n:number){
  play(false)
  for(const video of [global.current!,wrist.current!]){
   video.pause()
   video.currentTime=position(n)
  }
  set(n)
 }
 useEffect(()=>{
  const a=global.current!,b=wrist.current!
  let initialized=false
  function enter(){
   if(initialized||a.readyState<1||b.readyState<1)return
   initialized=true
   for(const v of [a,b])v.currentTime=position(frame)
   loaded(true)
  }
  for(const v of [a,b]){
   v.addEventListener('loadedmetadata',enter)
   v.addEventListener('loadeddata',enter)
   v.addEventListener('canplay',enter)
  }
  enter()
  return ()=>{for(const v of [a,b]){
   v.removeEventListener('loadedmetadata',enter)
   v.removeEventListener('loadeddata',enter)
   v.removeEventListener('canplay',enter)
  }}
 },[])
 useEffect(()=>{
  const el=global.current!
  let inView=false
  const check=()=>show(inView&&!document.hidden)
  const observer=new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;check()},{threshold:.08})
  const motion=matchMedia('(prefers-reduced-motion: reduce)')
  const stop=()=>{if(motion.matches)play(false)}
  observer.observe(el)
  document.addEventListener('visibilitychange',check)
  motion.addEventListener('change',stop)
  return ()=>{observer.disconnect();document.removeEventListener('visibilitychange',check);motion.removeEventListener('change',stop)}
 },[])
 useEffect(()=>{
  const a=global.current!,b=wrist.current!
  let cancelled=false,tick=0
  if(!ready||!intent||!visible||failed){a.pause();b.pause();run(false);return}
  function sync(){
   if(cancelled)return
   set(read(a))
   if(!b.seeking&&Math.abs(a.currentTime-b.currentTime)>1.5/fps)b.currentTime=a.currentTime
   tick=requestAnimationFrame(sync)
  }
  Promise.all([a.play(),b.play()]).then(()=>{
   if(!cancelled){run(true);sync()}
  }).catch(()=>{if(!cancelled){a.pause();b.pause();play(false)}})
  return ()=>{cancelled=true;cancelAnimationFrame(tick);a.pause();b.pause()}
 },[ready,intent,visible,failed])
 return <figure className="recovery-preview" aria-label="UR5 recovery recording">
  <div className="rp-monitor">
   <div className="rp-head">
    <span>UR5 <i>/</i> Episode 16</span>
    <span>30 FPS <i>/</i> 316 frames</span>
    <a href={href+'&frame='+at}>Inspect frame <ArrowUpRight/></a>
   </div>
   <div className="rp-views">
    {(['Global','Wrist'] as const).map((name,n)=><div key={name}>
     <video muted playsInline loop ref={n?wrist:global} preload="auto"
      onError={()=>fail(true)} aria-label={name+' camera'} src={'/assets/field-ur5-16-'+n+'.mp4'}/>
     <span>{name}</span>
    </div>)}
   </div>
   {failed?<div className="rp-issue">Video unavailable. <a href={href}>Open recording details</a></div>:
    <div className="rp-controls">
     <button disabled={!ready} aria-label={(moving?'Pause':'Play')+' recovery preview'} onClick={()=>play(!moving)}>
      {moving?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}
     </button>
     <div className="rp-time">F{String(at).padStart(3,'0')}<span>{(at/fps).toFixed(2)} s</span></div>
     <div className="rp-track">
      <svg viewBox="0 0 1000 44" preserveAspectRatio="none" aria-hidden="true">
       <rect x={x(close)} width={x(open)-x(close)} height="44" fill="#193865"/>
       <path d={target} stroke="#8796a8" strokeDasharray="4 3"/>
       <path d={trace} stroke="#88bbff"/>
       <path d={'M'+x(at)+' 0v44'} stroke="white" strokeWidth="2"/>
      </svg>
      <input type="range" min={0} max={last} value={at} disabled={!ready} aria-label="Recovery preview frame" aria-valuetext={'Frame '+at+' of '+last+', gripper command '+(active?'closed':'open')} onChange={e=>jump(Number(e.target.value))}/>
     </div>
     <button className="rp-grip" data-active={active} disabled={!ready} aria-label="Jump to grip command" onClick={()=>jump(close)}>
      <span>{active?'Grip active':'Grip window'}</span>F{close}–{open-1}
     </button>
    </div>}
  </div>
  <figcaption>
   <div><span>Original task</span>{original}</div>
   <div><span>Sarvam proposal · Recovery</span>{instruction}</div>
  </figcaption>
  <div className="rp-foot">
   <span>Measured gripper position in blue · Command in dashes</span>
   <span>Resized from <a href="https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj">EvntCN</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></span>
  </div>
 </figure>
}
