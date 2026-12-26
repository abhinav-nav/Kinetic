import {useEffect,useRef,useState} from 'react'
import {Pause,Play} from 'lucide-react'

// This lightweight excerpt is checked against the UR5 export by the browser
// test. Keep the raw robot telemetry and model responses out of the homepage.
const close=137,open=257,wrist=155,frames=316,fps=30,horizon=16
export function GripPlayer({href}:{href:string}){
 const ref=useRef<HTMLVideoElement>(null)
 const [at,seek]=useState(wrist),[running,play]=useState(false)
 const [ready,setReady]=useState(false),[error,fail]=useState(false)
 useEffect(()=>{
  const v=ref.current!
  const load=new IntersectionObserver(([e])=>{
   if(e.isIntersecting){v.src='/assets/field-ur5-16-1.mp4';load.disconnect()}
  },{rootMargin:'350px'})
  const visibility=new IntersectionObserver(([e])=>{if(!e.isIntersecting)v.pause()})
  const pause=()=>{if(document.hidden)v.pause()}
  load.observe(v);visibility.observe(v)
  document.addEventListener('visibilitychange',pause)
  return ()=>{load.disconnect();visibility.disconnect();document.removeEventListener('visibilitychange',pause)}
 },[])
 useEffect(()=>{
  const v=ref.current!
  if(!running)return
  let handle=0
  const tick=()=>{
   if(v.paused)return
   seek(Math.min(frames-1,Math.floor(v.currentTime*fps)))
   handle=requestAnimationFrame(tick)
  }
  tick()
  return ()=>cancelAnimationFrame(handle)
 },[running])
 function go(frame:number){
  const v=ref.current!
  v.pause();v.currentTime=(frame+.1)/fps;seek(frame)
 }
 function toggle(){
  const v=ref.current!
  if(!v.paused){v.pause();return}
  if(at===frames-1)go(0)
  v.play().catch(e=>{if(e.name!=='AbortError')fail(true)})
 }
 const active=at>=close&&at<open
 const valid=active?Math.min(horizon,open-at):0
 return <div className="grip-player">
  <a className="sv-frame" href={href} aria-label="Open wrist evidence for episode 16">
   <video ref={ref} muted playsInline preload="auto"
    onLoadedMetadata={e=>{e.currentTarget.currentTime=(wrist+.1)/fps;setReady(true)}}
    onPlay={()=>play(true)} onPause={e=>{play(false);seek(Math.min(frames-1,Math.floor(e.currentTarget.currentTime*fps)))}} onEnded={()=>seek(frames-1)} onError={()=>fail(true)}/>
   <span className="micro">UR5 &nbsp; / &nbsp; Wrist &nbsp; / &nbsp; F{at}</span>
  </a>
  {error?<small>Wrist preview unavailable. Open the recording in the station.</small>:<>
   <div className="grip-seek">
    <button disabled={!ready} onClick={toggle} aria-label={(running?'Pause':'Play')+' wrist recording'}>{running?<Pause/>:<Play/>}</button>
    <input type="range" min={0} max={frames-1} value={at} disabled={!ready} aria-label="Episode 16 frame"
      aria-valuetext={'Frame '+at+(active?', in the return grip':', outside the grip')}
      style={{backgroundImage:'linear-gradient(to right, #ddd '+close/frames*100+'%, #1c57ca 0 '+open/frames*100+'%, #ddd 0)'}}
      onChange={e=>go(+e.target.value)}/>
    <button disabled={!ready} className="grip-jump" onClick={()=>go(close)} aria-label="Jump to return grip">F{close}–{open-1}</button>
   </div>
   <div className="grip-mask">
    <div aria-hidden="true">{Array.from({length:horizon},(_,i)=><i key={i} data-keep={i<valid}/>)}</div>
    <span>{valid} / {horizon} return targets</span>
   </div>
   <small>Move the slider to see which of the next 16 actions count toward the return label. The blue bar marks the grip.</small>
  </>}
 </div>
}
