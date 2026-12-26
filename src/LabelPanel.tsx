import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,ChevronRight,Pause,Play,ScanLine,X} from 'lucide-react'
import {canUse,omittedTargets,returnConflict,type Label} from './semantic.ts'
import {gripSteps} from './grips.ts'
import {cameraRoles} from './recordingLayout.ts'
import type {Field} from './field.ts'
import type {LabelFlag} from './labelFlags.ts'
import './mining.css'

export function EvidenceFrame({field,file,frame}:{field:Field,file:string,frame:number}){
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
export function LabelPanel({field,label,blocker,jump,go,preview,active,stop,flagged}:{
 field:Field,label:Label,blocker?:LabelFlag,flagged:boolean,jump:(n:number,k:number)=>void,go:(n:number,pin?:{frame:number,camera:number})=>void,preview:(index:number)=>void,active?:number,stop:()=>void
}){
 const inspect=useRef<HTMLDialogElement>(null)
 const {window:w,proposed:p,check,events,flags}=label
 const pack=field.pack,{wrist,external}=cameraRoles(pack)
 const paired=w&&w.first!==w.last
 const disputed=returnConflict(label)
 const prior=paired?field.annotations?.labels.find(l=>l.episode===w.first):undefined
 const earlier=prior?.events.filter(e=>e.open-e.close>=5)??[]
 const [compare,toggleComparison]=useState(false)
 const matches=paired&&prior&&p.kind==='recovery'?events.flatMap(current=>{
  if(current.open-current.close<5||!['red','blue'].includes(current.color)||![current.color,'both'].includes(w.scene.choice))return []
  return earlier.filter(first=>first.color===current.color).map(first=>({first,current}))
 }):[]
 const task=pack.episodes.find(c=>c.id===label.episode)!.task
 const steps=canUse(label)?gripSteps(task,label,prior):[]
 const omitted=omittedTargets(task,label)
 const shorten=omitted.length>0
 const missing=new Set(omitted.map(c=>task.includes('cylinder')&&c==='red'?'red cylinder':c+' cube'))
 const title=p.kind==='recovery'?'Recovery':p.kind==='inspect'?'Needs review':'Transfer'
 return <>
  <div className="ml-title"><strong>{title}</strong><span>{p.instruction?p.repair?'105B Conversations':'Sarvam 105B':'Withheld'}</span></div>
  <p className="ml-copy">{p.instruction||'No instruction proposed. Check the camera frames and gripper trace.'}</p>
  {events.length>0&&<div className="ml-grips">{events.map((e,i)=>
   <div className="ml-chips" key={e.close}>
    <button onClick={()=>jump(e.frame,wrist)} title="Inspect the wrist image"><i data-color={e.color}/>{e.color} · F{e.frame}</button>
    <button onClick={()=>jump(e.open,external)} title="Inspect the gripper opening command">Open F{e.open}</button>
    <button aria-label={(active===i?'Pause':'Play')+' grip '+(i+1)} title="Play from just before closing to just after opening"
      onClick={()=>active===i?stop():preview(i)}>{active===i?<Pause/>:<Play/>}</button>
   </div>
  )}</div>}
  {!!flags.length&&<div className="ml-flag">{flags.join(' · ')}</div>}
  <button className="ml-detail" onClick={()=>{stop();inspect.current?.showModal()}}><ScanLine/>{paired?'Compare the cut':'Inspect evidence'}<ChevronRight/></button>
  <dialog ref={inspect} className="ml-dialog" aria-label="Label evidence" onClose={()=>toggleComparison(false)}>
   <div className="ml-heading"><h2>Episode {label.episode} · {title}</h2><button onClick={()=>inspect.current?.close()} aria-label="Close evidence"><X/></button></div>
   <div className="ml-compare">
    <small>Source task</small><span>{task.split(/(red cylinder|blue cube|red cube)/gi).map((word,i)=>missing.has(word.toLowerCase())?<mark key={i}>{word}</mark>:word)}</span>
    <small>Proposed label</small><span>{p.instruction||'Proposal withheld'}</span>
   </div>
   {shorten&&<p className="ml-change">The highlighted target belongs to the full task. Check whether this segment should include it.</p>}
   {disputed&&<section className="ml-returns" aria-label="Return evidence">
    <strong>Why Kinetic withheld this instruction</strong>
    <p>“Return” requires an earlier sustained grip on the same color and evidence that the object moved. Prism checks colors and destination. It does not see the previous segment.</p>
    {prior?<button onClick={()=>{inspect.current?.close();go(prior.episode)}}>Episode {prior.episode} · {earlier.length?earlier.map(e=>e.color+' F'+e.frame).join(', '):'No sustained grip'} <ArrowUpRight/></button>:<small>No earlier linked segment</small>}
    <small>Current grip{events.length===1?'':'s'} · {events.map(e=>e.color+' F'+e.frame).join(', ')||'None'}</small>
    <small>Displacement · {paired?w.scene.choice:'Unobserved'}</small>
   </section>}
   {w&&<><div className="ml-pair">
    {[[w.first,w.left],[w.last,w.right]].map(([id,f])=>{
     const file=pack.episodes.find(c=>c.id===id)!.cameras[external].file
     return <figure key={id+'-'+f}><EvidenceFrame field={field} file={file} frame={f}/>
      <figcaption>Episode {id} · F{f}</figcaption></figure>
    })}
   </div>
   <p>{paired?'Tabletop crops before and after the cut. The recording skips the intervening action.':'Tabletop crops from one continuous recording.'}</p>
   <div className="ml-result"><strong>Clef · scene change</strong><span>{w.scene.choice} · {pct(w.scene.probabilities[w.scene.choice])}</span></div></>}
   {prior&&matches.length>0&&<>
    <button className="ml-result ml-pick-toggle" aria-expanded={compare} onClick={()=>toggleComparison(!compare)}>
     <strong>Compare wrist grips</strong><span>{compare?'Hide':matches.map(x=>x.current.color+' · F'+x.first.frame+' → F'+x.current.frame).join(', ')}</span>
    </button>
    {compare&&<section className="ml-witness" aria-label="Matching wrist grips">
     {matches.map(({first,current})=><div key={first.frame+'-'+current.frame}>
      {[{clip:prior,pick:first},{clip:label,pick:current}].map(({clip,pick})=><button key={clip.episode}
       onClick={()=>{inspect.current?.close();if(clip===label)jump(pick.frame,wrist);else go(clip.episode,{frame:pick.frame,camera:wrist})}}>
       <EvidenceFrame field={field} file={pack.episodes.find(c=>c.id===clip.episode)!.cameras[wrist].file} frame={pick.frame}/>
       <strong>Episode {clip.episode} · F{pick.frame}<ArrowUpRight/></strong>
       <small>Clef · {pick.color} · {pct(pick.model.probabilities[pick.color])}</small>
      </button>)}
     </div>)}
     <small>{blocker?'Earlier evidence is disputed. ':''}Matching colors support a possible return. They cannot prove object identity or task success.</small>
    </section>}
   </>}
   {events.map((e,i)=><button key={i} className="ml-result" onClick={()=>{inspect.current?.close();jump(e.frame,wrist)}}>
    <strong>Clef · wrist F{e.frame}</strong><span>{e.color} · {pct(e.model.probabilities[e.color])} ↗</span>
    <small>{steps[i]?(steps[i].verb==='return'?'Return ':'Place ')+steps[i].color+' '+steps[i].object:'Grip'} · {pack.robot==='ur5'?'':'estimated '}F{e.close}–{e.open-1} · {e.open-e.close} rows</small>
   </button>)}
   <div className="ml-result"><strong>Sarvam 105B</strong><span>{p.repair?'Rewritten by 105B Conversations':'Label generation'}</span>
   <small>{p.reason} {p.constraint?'Original constraint retained.':''}</small></div>
   <div className="ml-result"><strong>Sarvam Prism</strong><span>{check?check.choice+' · '+pct(check.probabilities[check.choice]):'No check'}</span>
   <small>Checks the proposed target order and destination against wrist labels. Scores are model probabilities. They cannot establish a successful grasp or placement.</small></div>
   {label.related.length>0&&<><h3>Similar instructions · EmbeddingGemma 2</h3><div className="ml-chips">{label.related.map(x=>
    <button key={x.episode} onClick={()=>{inspect.current?.close();go(x.episode)}}>Ep {x.episode} · {x.score.toFixed(2)} <ArrowUpRight/></button>)}</div></>}
   <p>{blocker?'On hold. Review the flag on episode '+blocker.episode+' before using this recovery.':flagged?'A reviewer flagged this episode. Resolve the flag before confirming.':canUse(label)?'Review the instruction and footage before confirming.':'Withheld from semantic export. '+flags.join(' · ')}</p>
   <small>Saved Sarvam run · {field.annotations!.run.slice(0,12)}</small>
  </dialog>
 </>
}
