// Only compare the playback positions of the two prepared clips. The hardware
// capture clocks and image content cannot be inferred from video.currentTime.
export type Track=Pick<HTMLVideoElement,'currentTime'|'seeking'|'readyState'|'error'|'duration'|'paused'|'ended'|'pause'|'play'>
export type PairReading=
 |{phase:'seeking',target:number}
 |{phase:'still'|'playing',frame:number,other:number}
 |{phase:'error',message:string,failed?:number}
type Options={
 fps:number,frames:number,from:number,through:number,playing:boolean,
 read:(reading:PairReading)=>void,stop:(frame:number)=>void
}
const display={
 now:()=>performance.now(),
 schedule:(cb:()=>void)=>requestAnimationFrame(cb),
 cancel:(id:number)=>cancelAnimationFrame(id)
}
const waitLimit=8000
const sample=(time:number,fps:number,last:number)=>Math.min(last,Math.floor(time*fps+1e-5))

// Drive both views through one lifecycle. Neither starts until the other has
// decoded the requested position. Once playing, use the left media clock for
// the chart and stop both on a stall, a large disagreement, or the excerpt end.
export function followPair(views:Track[],options:Options,timer=display){
 const {fps,frames,from,through,playing,read,stop}=options
 const last=frames-1
 let active=true,handle=0,position=from,clock=from
 let began=timer.now(),restarts:number[]=[]
 const pause=()=>views.forEach(v=>v.pause())
 function finish(){
  active=false
  timer.cancel(handle)
  pause()
 }
 function problem(message:string,failed?:number){
  if(!active)return
  finish()
  read({phase:'error',message,failed})
  if(playing)stop(clock)
 }
 function valid(){
  const failed=views.findIndex(v=>v.error)
  if(failed!==-1){problem('Camera unavailable',failed);return false}
  if(timer.now()-began>waitLimit){problem('The two views could not stay aligned');return false}
  return true
 }
 function seek(){
  if(!active||!valid())return
  if(views.some(v=>v.readyState<1)){handle=timer.schedule(seek);return}
  const short=views.findIndex(v=>!Number.isFinite(v.duration)||v.duration*fps<=last+.1)
  if(short!==-1){problem('Recording ends before the final sample',short);return}
  // Stay inside the requested video frame rather than exactly at a boundary.
  for(const v of views)v.currentTime=(position+.1)/fps
  handle=timer.schedule(settle)
 }
 function settle(){
  if(!active||!valid())return
  if(views.some(v=>v.readyState<2||v.seeking||sample(v.currentTime,fps,last)!==position)){
   handle=timer.schedule(settle);return
  }
  if(!playing){read({phase:'still',frame:position,other:position});return}
  let started=false
  const ready=Promise.all(views.map(v=>v.play()))
  ready.then(()=>{started=true},()=>problem('Playback interrupted'))
  function wait(){
   if(!active||!valid())return
   if(!started){handle=timer.schedule(wait);return}
   began=timer.now()
   tick()
  }
  handle=timer.schedule(wait)
 }
 function align(){
  pause()
  read({phase:'seeking',target:position})
  began=timer.now()
  seek()
 }
 let previous=-1,previousOther=-1
 function tick(){
  if(!active||!valid())return
  const [a,b]=views
  const frame=sample(a.currentTime,fps,last),other=sample(b.currentTime,fps,last)
  if(Math.min(frame,other)>=through){finish();stop(through);return}
  if(views.some(v=>v.readyState<2||v.seeking)||Math.abs(frame-other)>1||views.some(v=>v.paused&&!v.ended)){
   const now=timer.now()
   restarts=restarts.filter(t=>now-t<4000)
   if(restarts.length>=4){problem('The views drifted apart. Try a slower speed');return}
   restarts.push(now)
   position=Math.max(from,Math.min(through,frame,other))
   previous=previousOther=-1
   align()
   return
  }
  if(frame!==previous||other!==previousOther){
   clock=Math.min(frame,through)
   previous=frame;previousOther=other;began=timer.now()
   read({phase:'playing',frame:clock,other})
  }
  handle=timer.schedule(tick)
 }
 align()
 return finish
}
