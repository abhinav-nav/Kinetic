import {lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react'
import {ArrowUpRight,ChevronLeft,ChevronRight,FileUp,ScanLine,X} from 'lucide-react'
import type {Dataset} from './desk.ts'
import {loadField} from './field.ts'
import {attachFile,referenceFile,referenceKey,selection,type EvidenceFrame} from './miningInput.ts'
import {cropEvidence,type Crop} from './cropEvidence.ts'
import {maxJobEpisodes,maxJobImages} from './miningProtocol.ts'
import './miningPanel.css'

const Runner=import.meta.env.MODE==='web'?null:lazy(()=>import('./StationRun.tsx'))
type Options={data:Dataset,attach:(next:Dataset)=>void,locate:(at:EvidenceFrame)=>void,disabled:boolean}

export function MiningPanel(props:Options){
 const [shown,show]=useState(false)
 const inspection=props.data.field?.inspection
 if(!inspection||!('summary' in inspection))return null
 const {summary:s}=inspection
 return <div className="km-start">
  <ScanLine/>
  <div><strong>Label this recording</strong>
   <span>{s.wristCrops} grip {s.wristCrops===1?'event':'events'} · {s.pairedCuts+s.continuousComparisons} scene {s.pairedCuts+s.continuousComparisons===1?'comparison':'comparisons'}</span>
  </div>
  <button disabled={props.disabled} onClick={()=>show(true)}>Inspect evidence <ArrowUpRight/></button>
  {shown&&<MiningDialog {...props} close={()=>show(false)}/>}
 </div>
}

function MiningDialog({data,attach,locate,close}:Options&{close:()=>void}){
 const field=data.field!,pack=field.pack
 const {groups}=useMemo(()=>selection({field,report:data.report}),[field,data.report])
 const frames=useMemo(()=>groups.flatMap(g=>g.frames),[groups])
 const [index,move]=useState(0)
 const [images,set]=useState<Crop[]>([])
 const [decoding,issue]=useState(''),[message,say]=useState('')
 const [busy,working]=useState(false),[active,processing]=useState(false)
 const modal=useRef<HTMLDialogElement>(null),picker=useRef<HTMLInputElement>(null)
 const alive=useRef(true)
 const group=groups[index]
 const current=pack.episodes.find(e=>e.id===group.episode)!
 const reference=referenceKey(pack)
 const eligible=frames.length<=maxJobImages&&pack.episodes.length<=maxJobEpisodes
 const station=Runner&&document.documentElement.dataset.edition!=='review'
 useEffect(()=>{
  const el=modal.current!
  el.showModal()
  alive.current=true
  return ()=>{alive.current=false;el.close()}
 },[])
 useEffect(()=>{
  const stop=new AbortController()
  const targets=eligible?frames:group.frames
  set([]);issue('')
  async function collect(){
   for(const at of targets){
    const crop=await cropEvidence(field,at,stop.signal)
    if(!stop.signal.aborted)set(prior=>[...prior,crop])
   }
  }
  void collect().catch(e=>{if(!stop.signal.aborted)issue(e instanceof Error?e.message:'Preview unavailable.')})
  return ()=>stop.abort()
 },[frames,field,eligible,eligible?0:index])
 async function apply(file:File|Promise<File>,existingFile=false){
  if(busy)return
  say('');working(true)
  try{
   const next=await attachFile(data,await file,existingFile)
   if(alive.current)attach(next)
  }catch(e){
   if(alive.current)say(e instanceof SyntaxError?'Choose a valid kinetic-labels.json file.':e instanceof Error?e.message:'Could not read this label set.')
  }finally{if(alive.current)working(false)}
 }
 const blocked=busy||active
 const done=images.length===(eligible?frames.length:group.frames.length)
 return <dialog className="km-dialog" ref={modal} aria-labelledby="km-heading" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
  <div className="km-head">
   <div><h2 id="km-heading">Camera evidence</h2>
    <p>{pack.episodes.length} {pack.episodes.length===1?'episode':'episodes'} · {frames.length} selected images · {pack.fps} Hz</p>
   </div>
   <button aria-label="Close camera evidence" disabled={busy} onClick={close}><X/></button>
  </div>
  <div className="km-body">
   <section className="km-view" aria-label="Selected camera frames">
    <div className="km-controls">
     <button aria-label="Previous selection" disabled={!index} onClick={()=>move(index-1)}><ChevronLeft/></button>
     <select aria-label="Evidence selection" value={index} onChange={e=>move(Number(e.target.value))}>
      {groups.map((g,n)=><option key={n} value={n}>{n+1} / {groups.length} · Ep {g.episode} · {g.role==='pick'?'Grip F'+g.close:g.role==='cut'?'Recording cut':'Same run'}</option>)}
     </select>
     <button aria-label="Next selection" disabled={index===groups.length-1} onClick={()=>move(index+1)}><ChevronRight/></button>
    </div>
    <div className="km-images">
     {group.frames.map((frame,k)=>{
      const image=images.find(item=>item.at===frame)
      return <figure key={k}>
       {image?<img src={image.jpeg} alt={frame.role+' crop of episode '+frame.episode+' at frame '+frame.frame}/>:<div>{decoding?'Image unavailable':'Reading camera…'}</div>}
       <figcaption>
        <span>Episode {frame.episode} · {pack.cameras[frame.camera]} · F{frame.frame}</span>
        <button onClick={()=>locate(frame)} disabled={blocked}>Open frame <ArrowUpRight/></button>
       </figcaption>
      </figure>
     })}
    </div>
    <h3>{group.role==='pick'?'Grip interval · F'+group.close+'–'+(group.open!-1):group.role==='cut'?'Before and after the cut':'Between grips in one run'}</h3>
    <p>{group.role==='pick'?'Check the object between the jaws. A close command alone cannot confirm a pickup.':'Compare object positions relative to the box. Check both frames for occlusion.'}</p>
    <h3>Source task</h3><p>{current.task}</p>
    {decoding?<p role="alert">{decoding}</p>:!done&&<p role="status">Preparing {images.length+1} of {eligible?frames.length:group.frames.length}…</p>}
   </section>
   <section className="km-side">
    <h3>Training labels</h3>
    <p>Loading proposals keeps your notes and motion decisions. Each new label needs review.{data.project?' Save the labelled dataset as a separate project.':''}</p>
    <input ref={picker} type="file" accept=".json" hidden aria-label="Label file" onChange={e=>{
     const f=e.target.files?.[0]
     if(f)void apply(f,true)
     e.target.value=''
    }}/>
    {reference&&<>
     <button className="km-primary" disabled={blocked} onClick={()=>void apply(loadField(reference).then(ref=>referenceFile({field,report:data.report},ref)))}>Use saved Sarvam predictions</button>
     <p>Only for exact matches to the reference footage, tasks and robot samples. No credits used.</p>
    </>}
    <button className="km-outline" disabled={blocked} onClick={()=>picker.current?.click()}><FileUp/> Attach label file</button>
    {busy&&<p role="status">Verifying recordings and labels…</p>}
    {message&&<p role="alert">{message}</p>}
    {station&&eligible&&Runner?<Suspense fallback={<p>Loading station…</p>}>
     <Runner field={field} images={images} ready={done&&!decoding} apply={apply} busy={busy} processing={processing}/>
    </Suspense>:<div className="km-help">
     <h3>Generate new proposals</h3>
     {station?<p>Use the local labeler for batches above {maxJobEpisodes} episodes or {maxJobImages} images.</p>:
      <p>Use the desktop labeler to generate kinetic-labels.json, then attach it here. The labeler has its own crop preview. This page keeps the recordings in your browser.</p>}
     {import.meta.env.MODE==='web'&&<a href="/?station=import#labeler" target="_blank" rel="noreferrer">Open labeler instructions <ArrowUpRight/></a>}
    </div>}
   </section>
  </div>
 </dialog>
}
