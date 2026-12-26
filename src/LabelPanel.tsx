import {useEffect,useRef} from 'react'
import {ArrowUpRight,ChevronRight,ScanLine,X} from 'lucide-react'
import {canUse,type Label} from './semantic.ts'
import type {Field} from './field.ts'
import './mining.css'

function EvidenceFrame({field,file,frame}:{field:Field,file:string,frame:number}){
 const ref=useRef<HTMLVideoElement>(null)
 useEffect(()=>{
  const v=ref.current!,local=field.files?.get(file)
  const src=local?URL.createObjectURL(local):'/assets/'+file
  v.src=src
  return ()=>{v.removeAttribute('src');v.load();if(local)URL.revokeObjectURL(src)}
 },[field,file])
 return <video ref={ref} muted playsInline preload="auto" onLoadedMetadata={ev=>ev.currentTarget.currentTime=(frame+.1)/field.pack.fps}/>
}
const pct=(x:number)=>Math.round(x*100)+'%'
export function LabelPanel({field,label,jump,go}:{field:Field,label:Label,jump:(n:number,k:number)=>void,go:(n:number)=>void}){
 const inspect=useRef<HTMLDialogElement>(null)
 const {window:w,proposed:p,check,events,flags}=label
 const pack=field.pack,last=pack.cameras.length-1
 const paired=w&&w.first!==w.last
 const title=p.kind==='recovery'?'Recovery':p.kind==='inspect'?'Needs review':'Transfer'
 return <>
  <div className="ml-title"><strong>{title}</strong><span>{p.instruction?p.repair?'105B Conversations':'Sarvam 105B':'Withheld'}</span></div>
  <p className="ml-copy">{p.instruction||'No instruction proposed. Check the camera frames and gripper trace.'}</p>
  <div className="ml-chips">{events.map(e=><button key={e.close} onClick={()=>jump(e.frame,last)}>
    <i data-color={e.color}/>{e.color} · F{e.frame}</button>)}</div>
  {!!flags.length&&<div className="ml-flag">{flags.join(' · ')}</div>}
  <button className="ml-detail" onClick={()=>inspect.current?.showModal()}><ScanLine/>{paired?'Compare the cut':'Inspect evidence'}<ChevronRight/></button>
  <dialog ref={inspect} className="ml-dialog" aria-label="Label evidence">
   <div className="ml-heading"><h2>Episode {label.episode} · {title}</h2><button onClick={()=>inspect.current?.close()} aria-label="Close evidence"><X/></button></div>
   <p><small>Source task</small> {pack.episodes.find(c=>c.id===label.episode)?.task}</p>
   <p><small>Proposed label</small> {p.instruction||'Proposal withheld'}</p>
   {w&&<><div className="ml-pair">
    {[[w.first,w.left],[w.last,w.right]].map(([id,f])=>{
     const file=pack.episodes.find(c=>c.id===id)!.cameras[0].file
     return <figure key={id+'-'+f}><EvidenceFrame field={field} file={file} frame={f}/>
      <figcaption>Episode {id} · F{f}</figcaption></figure>
    })}
   </div>
   <p>{paired?'Tabletop crops before and after the cut. The recording skips the intervening action.':'Tabletop crops from one continuous recording.'}</p>
   <div className="ml-result"><strong>Clef · scene change</strong><span>{w.scene.choice} · {pct(w.scene.probabilities[w.scene.choice])}</span></div></>}
   {events.map((e,i)=><button key={i} className="ml-result" onClick={()=>{inspect.current?.close();jump(e.frame,last)}}>
    <strong>Clef · wrist F{e.frame}</strong><span>{e.color} · {pct(e.model.probabilities[e.color])} ↗</span>
    <small>Gripper interval F{e.close}–{e.open} · {((e.open-e.close)/pack.fps).toFixed(2)} s</small>
   </button>)}
   <div className="ml-result"><strong>Sarvam 105B</strong><span>{p.repair?'Rewritten by 105B Conversations':'Label generation'}</span>
   <small>{p.reason} {p.constraint?'Original constraint retained.':''}</small></div>
   <div className="ml-result"><strong>Sarvam Prism</strong><span>{check?check.choice+' · '+pct(check.probabilities[check.choice]):'No check'}</span>
   <small>Checks the proposed target order and destination against wrist labels. Scores are model probabilities. They cannot establish a successful grasp or placement.</small></div>
   {label.related.length>0&&<><h3>Similar instructions · EmbeddingGemma 2</h3><div className="ml-chips">{label.related.map(x=>
    <button key={x.episode} onClick={()=>{inspect.current?.close();go(x.episode)}}>Ep {x.episode} · {x.score.toFixed(2)} <ArrowUpRight/></button>)}</div></>}
   <p>{canUse(label)?'Review the instruction and footage before confirming.':'Withheld from semantic export. '+flags.join(' · ')}</p>
   <small>Saved Sarvam run · {field.annotations!.run.slice(0,12)}</small>
  </dialog>
 </>
}
