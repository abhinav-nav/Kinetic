import {useEffect,useRef,useState} from 'react'
import {ArrowRight,Link2,RefreshCw,X} from 'lucide-react'
import type {Clip,Field} from './field.ts'
import type {Excerpt} from './Recording.tsx'
import {followPair,type PairReading} from './pairClock.ts'
import './pairedRecording.css'

type Props={
 labels:boolean,field:Field,clip:Clip,camera:number,row:number,playing:boolean,speed:number,excerpt?:Excerpt,
 setRow:(n:number)=>void,play:(b:boolean)=>void,choose:(camera:number)=>void,single:(camera:number)=>void
}

export function viewName(name:string){
 return name==='handeye'?'Wrist':name[0].toUpperCase()+name.slice(1)
}

export function PairedRecording(props:Props){
 const [revision,reload]=useState(0)
 return <Pair key={revision} {...props} retry={()=>reload(r=>r+1)}/>
}

function Pair({labels,field,clip,camera,row,playing,speed,excerpt,setRow,play,choose,single,retry}:Props&{retry:()=>void}){
 const {fps,cameras}=field.pack
 // The order of array entries is local to each folder. Keep the scene on
 // the left even if the input has the wrist first. Pass original IDs to flags.
 const first=cameras[0]==='handeye'||cameras[0]==='wrist'?1:0
 const order=[first,1-first]
 const [state,show]=useState<PairReading>({phase:'seeking',target:row})
 const panel=useRef<HTMLDivElement>(null)
 const cursor=useRef(row)
 cursor.current=row
 const fault=useRef(false)
 useEffect(()=>{
  const videos=Array.from(panel.current!.querySelectorAll('video'))
  const sources=videos.map((v,i)=>{
   const {file}=clip.cameras[i===0?first:1-first]
   const local=field.files?.get(file)
   const url=local?URL.createObjectURL(local):'/assets/'+file
   v.src=url
   return ()=>{
    v.pause();v.removeAttribute('src');v.load()
    if(local)URL.revokeObjectURL(url)
   }
  })
  return ()=>sources.forEach(dispose=>dispose())
 },[field,clip,first])
 useEffect(()=>{
  panel.current!.querySelectorAll('video').forEach(v=>v.playbackRate=speed)
 },[speed,clip,field])
 // Row updates from a playing clip must never restart its own playback.
 const still=playing?null:row
 useEffect(()=>{
  if(fault.current){
   if(playing)play(false)
   return
  }
  const videos=Array.from(panel.current!.querySelectorAll('video'))
  return followPair(videos,{
   fps,frames:clip.frames,from:still??excerpt?.from??cursor.current,through:excerpt?.through??clip.frames-1,playing,
   read:next=>{
    show(next)
    if(next.phase==='error')fault.current=true
    if(next.phase==='playing'&&next.frame!==cursor.current)setRow(next.frame)
   },
   stop:frame=>{setRow(frame);play(false)}
  })
 },[fps,clip,field,playing,still,excerpt,setRow,play])
 const error=state.phase==='error'?state:undefined
 const pending=state.phase==='seeking'||state.phase==='playing'&&!playing||
  state.phase==='still'&&(playing||state.frame!==row)
 const delta=state.phase==='playing'?state.other-state.frame:0
 const name=(k:number)=>viewName(cameras[k])
 const next=clip.cameras[camera].repeats.find(n=>n>row)??clip.cameras[camera].repeats[0]
 const fallback=error?.failed===undefined?camera:order[1-error.failed]
 return <>
  {field.key&&!field.files&&!playing&&!pending&&!error&&<FrameLink key={row+':'+camera}
   href={location.origin+'/?station&set='+field.key+'&episode='+clip.id+(labels?'&labels':'')+'&pair&frame='+row+'&camera='+encodeURIComponent(cameras[camera])}
   title={name(camera)+' · Episode '+clip.id+' · F'+row}/>}
  <div className="pc-panes" role="group" aria-label="Paired camera views" ref={panel}>
   {order.map((k,i)=>{
    const cam=clip.cameras[k],active=camera===k,n=row+(i?delta:0)
    const repeat=cam.repeats.includes(n)
    return <button key={k} aria-label={'Select '+name(k)+' view for evidence'} className="pc-view" aria-pressed={active} disabled={!!error}
     onClick={()=>choose(k)} title={'Pause and select '+name(k)+' as the evidence view'}>
     <span className="pc-image"><video className="pc-film" aria-label={name(k)+' recording'} muted playsInline preload="auto" disablePictureInPicture/></span>
     <span className="pc-caption">
      <b>{name(k)}</b>
      {active&&<span className="pc-selected">Selected</span>}
      {!pending&&!error&&<span className="pc-original" title={'Original video frame '+(cam.first+n)}>
       {repeat&&<em title="This source image is identical to the previous one">Repeat</em>} Source {cam.first+n}
      </span>}
     </span>
    </button>
   })}
   {error&&<div className="pc-error" role="alert">
    <p>{error.failed!==undefined?name(order[error.failed])+' · ':''}{error.message}.</p>
    <div><button onClick={retry}><RefreshCw/>Retry pair</button><button onClick={()=>single(fallback)}>Use {name(fallback)} only</button></div>
   </div>}
  </div>
  <div className="pc-strip">
   <span className="pc-clock" data-alert={!!error||!!delta||pending} title="Playback compares clip positions. Pause to align both views to the same sample.">
    {error?'Pair unavailable':pending?'Aligning views…':playing?(delta?'1 frame apart':'Playing together'):'Aligned at F'+row}
   </span>
   {excerpt?<span>{excerpt.index===undefined?'Forecast':'Grip '+(excerpt.index+1)} · F{excerpt.from}–{excerpt.through}</span>:
    !error&&next!=null?<button onClick={()=>{play(false);setRow(next)}} title="Jump to an image identical to its predecessor in the selected source">
     Next repeat · F{next} <ArrowRight/></button>:!error?<span>Evidence · {name(camera)}</span>:null}
  </div>
 </>
}

function FrameLink({href,title}:{href:string,title:string}){
 const dialog=useRef<HTMLDialogElement>(null),field=useRef<HTMLInputElement>(null)
 const [result,say]=useState('')
 const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname)
 async function copy(){
  try{await navigator.clipboard.writeText(href);say('Link copied')}
  catch{field.current?.select();say('Select the link and copy it manually.')}
 }
 return <div className="pc-link">
  <button aria-label="Frame link" title="Link to the reference episode at this frame" onClick={()=>{
   say('');dialog.current?.showModal()
  }}><Link2/><span>Frame link</span></button>
  <dialog ref={dialog} aria-label="Reference frame link">
   <div><b>{title}</b><button aria-label="Close frame link" onClick={()=>dialog.current?.close()}><X/></button></div>
   <p>Open the reference recording at this frame with both cameras. Reviews and project files stay in this browser.</p>
   {local&&<p>This link works on this computer while the local server is running.</p>}
   <input aria-label="Reference frame URL" readOnly value={href} ref={field} onFocus={e=>e.target.select()}/>
   <div><span role="status">{result}</span><button onClick={()=>void copy()}>Copy link</button></div>
  </dialog>
 </div>
}
