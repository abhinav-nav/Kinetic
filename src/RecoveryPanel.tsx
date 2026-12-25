import React,{useEffect,useRef,useState} from 'react'
import {Download,History,Trash2} from 'lucide-react'
import {download} from './archive.ts'
import {time} from './domain.ts'
import {discardInterrupted,listInterrupted,readInterrupted,type Draft,type Recovered} from './recovery.ts'
import './recovery.css'

export function RecoveryPanel(){
 const [rows,set]=useState<Draft[]>([]),[opened,view]=useState<Recovered>()
 const [index,seek]=useState(0),[loading,load]=useState(''),[error,notify]=useState('')
 const seq=useRef(0)
 async function refresh(){
  const token=++seq.current
  try{
   const list=await listInterrupted()
   if(token!==seq.current)return
   set(list)
   view(old=>list.some(d=>d.id===old?.partial.id&&d.count===old.partial.frames.length)?old:undefined)
  }catch(e){if(token===seq.current)notify((e as Error).message)}
 }
 useEffect(()=>{
  void refresh()
  const id=setInterval(()=>{if(!document.hidden)void refresh()},5000)
  return ()=>{seq.current++;clearInterval(id)}
 },[])
 async function act(d:Draft,remove=false){
  if(remove&&!confirm('Discard this interrupted recording and all its saved frames from this browser?'))return
  load(d.id);notify('');view(undefined)
  try{
   if(remove){await discardInterrupted(d);await refresh()}
   else{const result=await readInterrupted(d);seek(result.partial.frames.length-1);view(result)}
  }catch(e){notify((e as Error).message);void refresh()}
  finally{load('')}
 }
 if(!rows.length&&!error)return null
 return <section className="recover" aria-label="Interrupted recordings">
  <h3><History size={18}/> Interrupted recordings · {rows.length}</h3>
  <p>Inspect the last frames saved on this device. The end may be missing. Start a fresh capture for review. These files cannot be approved or imported as takes.</p>
  {error&&<p role="alert">{error}</p>}
  {rows.map(d=>{
   const active=opened?.partial.id===d.id
   return <div key={d.id} className="recover-item">
    <div className="row">
     <div><strong>{d.command.task.object} → {d.command.task.bin}</strong> · {d.origin==='test'?'Simulation':d.origin} · {d.count} frames · {time(d.lastMs)}
     <p>{new Date(d.clock.startUTC).toLocaleString()} · {d.reason??'Capture did not commit'}</p></div>
     <div className="source"><button className="secondary" disabled={!!loading} onClick={()=>active?view(undefined):void act(d)} aria-expanded={active}>{loading===d.id?'Working…':active?'Close preview':'Inspect'}</button>
     <button disabled={!!loading} className="sub danger" onClick={()=>void act(d,true)}><Trash2/> Discard</button></div>
    </div>
    {active&&<div className="recover-player">
     <img src={opened.partial.frames[index]} alt={'Interrupted recording at '+time(opened.partial.samples[index].t)}/>
     <div>
      <small>PARTIAL · FRAME {index+1} / {d.count} · {time(opened.partial.samples[index].t)}</small>
      <input type="range" aria-label="Interrupted recording frame" value={index} min={0} max={d.count-1} onChange={e=>seek(Number(e.target.value))}/>
      <p dir="auto">{d.command.text}</p>
      <button className="secondary" onClick={()=>download(d.id+'.interrupted.json',JSON.stringify(opened))}><Download/> Download partial evidence</button>
     </div>
    </div>}
   </div>
  })}
 </section>
}
