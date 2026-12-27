import {useEffect,useRef,useState} from 'react'
import {cameraReference} from './cloudEvidence.ts'

type Props={snapshot:string,id:number,frames:number,disabled:boolean,onChange:()=>void}

// CloudReview remounts this component when the episode changes. Local files
// never enter the request, the saved run, or the exported review.
export default function CloudRecording({snapshot,id,frames,disabled,onChange}:Props){
 const reference=cameraReference(snapshot,id,frames)
 const [wrist,switchCamera]=useState(true)
 const [clip,select]=useState<File>()
 const [local,source]=useState('')
 const [broken,fail]=useState(false)
 const video=useRef<HTMLVideoElement>(null)
 const src=reference?'/assets/field-ur5-'+id+'-'+(wrist?1:0)+'.mp4':local
 useEffect(()=>{
  if(!clip)return
  const url=URL.createObjectURL(clip)
  source(url)
  return ()=>URL.revokeObjectURL(url)
 },[clip])
 return <div className="cf-recording">
  {reference?<div className="cf-row">
    <small>UR5 · {wrist?'Wrist':'Overhead'} · 30 fps</small>
    <button disabled={disabled} onClick={()=>{fail(false);switchCamera(!wrist);onChange()}}>Show {wrist?'overhead':'wrist'}</button>
   </div>:<>
    <label>Local video for episode {id} · optional
     <input type="file" accept="video/mp4,video/webm" disabled={disabled}
      onChange={e=>{source('');select(e.currentTarget.files?.[0]);fail(false);onChange()}}/>
    </label>
    <p className="cf-fine">MP4 or WebM stays on this device. Check the episode ID yourself. Changing episodes clears the video.</p>
   </>}
  {src&&<video key={src} ref={video} src={src} muted controls playsInline preload="metadata" aria-label={'Footage for episode '+id} onError={()=>{fail(true);onChange()}}/>}
  {broken&&<p role="alert">Video unavailable. Inspect your recording separately before confirming.</p>}
  {reference&&<><div className="cf-row">
    {reference.picks.map(p=><button key={p.frame} disabled={disabled||broken} onClick={()=>{
     const el=video.current
     if(el){el.pause();el.currentTime=(p.frame+.1)/30}
    }}>{p.color} · F{p.frame}</button>)}
    <a href={'/?station&set=ur5&episode='+id+'&labels'} target="_blank" rel="noopener noreferrer">Inspect trace ↗</a>
   </div>
   <p className="cf-fine">EvntCN · CC BY 4.0 · {reference.hold?'Flag for review · '+reference.hold:'Saved wrist observations'}</p></>}
 </div>
}
