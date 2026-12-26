import {useMemo,useRef,useState} from 'react'
import {Download,Split,X} from 'lucide-react'
import type {Dataset} from './desk.ts'
import {fieldStats} from './field.ts'
import {plan,exportSplit} from './training.ts'

export function Training({data}:{data:Dataset}){
 const field=data.field!,p=field.pack
 const dialog=useRef<HTMLDialogElement>(null)
 const [trim,setTrim]=useState(false),[pending,setPending]=useState(false),[error,fail]=useState('')
 const stats=useMemo(()=>fieldStats({field,report:data.report}),[field,data.report])
 const options={trim,pending}
 const result=plan(data,options)
 const omitted=p.episodes.length-result.train-result.validation
 function save(){
  try{
   const bytes=exportSplit(data,options)
   const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/zip'}))
   const a=document.createElement('a')
   a.href=url;a.download='kinetic-'+(field.key??'field')+(result.pending?'-draft':'')+'-split.zip'
   a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
  }catch{fail('Unable to create split. Reopen the recording folder and try again.')}
 }
 return <>
  <button onClick={()=>dialog.current?.showModal()}><Split/>Prepare split</button>
  <dialog className="split-dialog" ref={dialog} aria-label="Prepare split">
   <div className="dk-line"><h2>Prepare split</h2><button onClick={()=>dialog.current?.close()} aria-label="Close split"><X/></button></div>
   <p>{p.name} · {p.frames.toLocaleString('en-US')} rows · {p.episodes.length} episodes</p>
   {stats.groups?<><h3>{stats.groups} original recordings</h3>
    <p>Splitting every fifth episode into validation would put {result.overlap} source recordings in both sets. Grouping by recording keeps all {stats.pairs} related groups together.</p></>:
    <p>Partitioned by episode ID. The source supplies no recording groups, so shared runs cannot be ruled out.</p>}
   {!!stats.measured&&<p>{stats.measured} measured and {stats.commanded} target rotation wraps. Small changes in tool orientation are preserved.</p>}
   {!!stats.repeats&&<p>{stats.repeats} repeated camera frames. The logged state changed in {stats.whileChanged} pairs. All are retained unless covered by a selected trim or exclusion.</p>}
   {!!stats.trim&&<label><input type="checkbox" checked={trim} onChange={e=>setTrim(e.target.checked)}/><span>Trim stationary edges <small>{stats.edge} episodes have unchanged actions and states for at least 0.5 s. Keep six samples of context. Dwell may be intentional.</small></span></label>}
   <label><input type="checkbox" checked={pending} onChange={e=>setPending(e.target.checked)}/><span>Include unreviewed episodes as a draft <small>Held and excluded episodes always stay out.</small></span></label>
   <div className="split-counts">{[[result.train,'Train'],[result.validation,'Validation'],[omitted,'Omitted'],[result.rows.toLocaleString('en-US'),'Rows']].map(([n,s])=><div key={s}><b>{n}</b>{s}</div>)}</div>
   <p>{result.removed.toLocaleString('en-US')} rows trimmed · {result.pending} pending. ZIP includes two CSV files, review notes and a manifest linking each frame range to the source cameras. Video stays separate.</p>
   {!result.rows?<p>Keep an episode or include unreviewed data to export.</p>:(!result.train||!result.validation)&&<p>Only one partition has eligible episodes.</p>}
   {error&&<p role="alert">{error}</p>}
   <button disabled={!result.rows} onClick={save}><Download/>Download {result.pending?'draft':'split'} ZIP</button>
  </dialog>
 </>
}
