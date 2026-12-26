import React,{useEffect,useMemo,useRef,useState} from 'react'
import {ArrowUpRight,CheckCircle2,CopyCheck,Pause,Upload} from 'lucide-react'
import {time,cap} from './domain.ts'
import {triage} from './batch.ts'
import {batches,reconcileBatch,transferBatch,type BatchTake,type Receipt} from './transfer.ts'
import type {QueueEntry} from './storage.ts'
import type {Project,Item} from './workspaceApi.ts'
import './transfer.css'

type Props={project:Project,items:Item[],busy:boolean,job:(title:string,fn:()=>Promise<void>)=>void,
 reload:()=>Promise<unknown>,open:(id:string)=>void,queue:(batchId:string)=>void,initial:string}
type Totals=Awaited<ReturnType<typeof transferBatch>>
const received=(r?:Receipt)=>r?.state==='present'||r?.state==='known'||r?.state==='created'
const short=(id:string)=>id.slice(0,7).toUpperCase()
const amount=(count:number)=>count+' take'+(count===1?'':'s')
const labels={present:'Already present',created:'Shared',known:'In project',conflict:'Conflict',failed:'Check needed',
 sending:'Checking',waiting:'Selected',skipped:'Skipped'}

export function BatchTransfer({takes,...props}:Props&{takes:QueueEntry[]}){
 const groups=useMemo(()=>batches(takes),[takes])
 const [chosen,choose]=useState(props.initial)
 const batchId=chosen||(groups.size===1?[...groups.keys()][0]:'')
 const group=groups.get(batchId)
 return <section className="panel kw-pad kw-stack kbt" aria-label="Share a video batch">
   <small>LOCAL QUEUE → {props.project.name}</small>
   <div><h2>Share a video batch</h2><p>Choose the takes your team should review. Each one gets a fresh pixel check on this station.</p></div>
   <label>Local batch
    <select value={batchId} disabled={props.busy} onChange={e=>choose(e.target.value)}>
     <option value="" disabled>Choose a batch</option>
     {[...groups].map(([id,rows])=><option key={id} value={id}>
      {short(id)} · {new Date(rows[0].created).toLocaleString()} · {rows.length} of {rows[0].batch.total} saved
     </option>)}
    </select>
   </label>
   {group&&<Selection key={batchId} {...props} rows={group}/>}
 </section>
}

function Selection({project,items,rows,busy,job,reload,open,queue}:Props&{rows:BatchTake[]}){
 const [checked,set]=useState<Record<string,boolean>>({})
 const [results,update]=useState<Record<string,Receipt>>({})
 const [totals,done]=useState<Totals>()
 const [checking,check]=useState(true)
 const [consent,allow]=useState(false)
 const [running,run]=useState(false),[stopping,pause]=useState(false)
 const transfer=useRef<AbortController|null>(null),stop=useRef(false)
 const batch=rows[0].batch
 useEffect(()=>()=>{transfer.current?.abort()},[])
 useEffect(()=>{
  const c=new AbortController()
  check(true);allow(false)
  void reconcileBatch(rows,items,c.signal).then(found=>{
   if(c.signal.aborted)return
   update(old=>{
    for(const [id,r] of Object.entries(old)){
     if(!found[id]||found[id].state==='known'&&received(r)&&r.itemId===found[id].itemId)
      found[id]=r
    }
    return {...found}
   })
   check(false)
  }).catch(()=>{if(!c.signal.aborted)check(false)})
  return ()=>c.abort()
 },[items,rows])
 const available=(row:BatchTake)=>!received(results[row.id])&&results[row.id]?.state!=='conflict'
 const selected=(row:BatchTake)=>available(row)&&(checked[row.id]??row.review!=='excluded')
 const choices=rows.filter(selected)
 const complete=rows.every(r=>received(results[r.id]))
 const invalid=rows.some(r=>r.batch.total!==batch.total)||new Set(rows.map(r=>r.batch.item)).size!==rows.length
 const blocked=checking||busy||running||invalid
 const count=choices.length
 const size=choices.reduce((n,t)=>n+t.jpegBytes,0)/(1024*1024)
 function change(list:BatchTake[],enabled:boolean){
  allow(false);done(undefined)
  set(old=>({...old,...Object.fromEntries(list.map(row=>[row.id,enabled]))}))
 }
 function share(){
  if(blocked||!consent||!count)return
  job('Sharing selected takes',async()=>{
   const c=new AbortController()
   transfer.current=c;stop.current=false;pause(false);run(true);allow(false);done(undefined)
   try{
    const summary=await transferBatch({batchId:batch.id,projectId:project.id,selected:choices,consent,
     signal:c.signal,stop:()=>stop.current,update:(id,r)=>update(old=>({...old,[id]:r}))})
    if(c.signal.aborted)return
    done(summary)
    if(summary.shared||summary.present||!summary.attention)await reload()
   }finally{
    transfer.current=null
    if(!c.signal.aborted){run(false);pause(false)}
   }
  })
 }
 return <>
  {invalid&&<p className="kw-privacy" role="alert">The batch has conflicting clip numbers or totals. Review individual takes before sharing.</p>}
  {rows.length!==batch.total&&<p className="kw-hint">Only {rows.length} of {batch.total} original clips are saved here. The other clips will stay out of this transfer.</p>}
  <div className="kw-line kbt-tools">
   <b>{checking?'Checking project copies…':count+' selected · '+size.toFixed(1)+' MiB of images'}</b>
   {!complete&&<div className="kw-actions">
    <button type="button" className="sub" disabled={blocked} onClick={()=>change(rows.filter(available),true)}>Select remaining</button>
    <button type="button" className="sub" disabled={blocked} onClick={()=>change(rows,false)}>Clear</button>
   </div>}
  </div>
  <ol>
  {rows.map(row=>{
   const r=results[row.id],task=row.command.task
   const state=r?.state??(selected(row)?'waiting':'skipped')
   return <li className="kbt-row" key={row.id} data-state={state}>
    <label>
     <input type="checkbox" checked={selected(row)} disabled={blocked||!available(row)} onChange={e=>change([row],e.target.checked)}/>
     <span><strong>Clip {row.batch.item} · {cap(task.object)} → {cap(task.bin)}</strong>
      <span>{row.origin==='test'?'Simulation':'Video'} · {time(row.batch.durationMs)} · {short(row.id)}</span>
     </span>
    </label>
    <div><strong>{labels[state]}</strong>
     <span>{r?.message??(row.review==='excluded'?'Excluded locally':triage(row)==='hold'?'Local hold':triage(row)==='inspect'?'Inspect locally':'Awaiting team check')}</span>
    </div>
    {r?.itemId&&<button disabled={busy} className="sub" aria-label={'Open project copy for clip '+row.batch.item} onClick={()=>open(r.itemId!)}><ArrowUpRight/></button>}
   </li>
  })}
  </ol>
  {totals&&<div role="status" className={'kbt-summary'+(totals.attention?' kbt-warning':'')}>
    <strong>{totals.shared} shared · {totals.present} already present · {totals.attention} {totals.attention===1?'needs':'need'} attention</strong>
   {totals.remaining>0&&<p>Paused with {amount(totals.remaining)} left to check. Confirm again to continue.</p>}
  </div>}
  {complete?<p className="kbt-complete"><CheckCircle2 size={18}/>{rows.length===1?'The saved take is':'All '+rows.length+' saved takes are'} in this project.</p>:
    <p className="kw-privacy">Workspace members can see the selected images, instructions, word timings and tracking data. Copies stay on this station. Personal notes and decisions stay private. Each take saves separately. Leaving stops the remaining transfers.</p>}
  {running?<div className="kw-line">
    <span className="kw-mono"><CopyCheck size={16}/> {rows.filter(r=>received(results[r.id])).length} of {rows.length} in project</span>
    <button className="secondary" disabled={stopping} onClick={()=>{stop.current=true;pause(true)}}><Pause/>{stopping?'Pausing…':'Pause after this take'}</button>
  </div>:complete?<button className="primary" disabled={blocked} onClick={()=>queue(batch.id)}>Open project queue <ArrowUpRight/></button>:<>
   <label className="kw-consent"><input type="checkbox" checked={consent} disabled={blocked||!count}
    onChange={e=>allow(e.target.checked)}/>I have permission to share the selected takes with this workspace.</label>
   <button className="primary" disabled={blocked||!consent||!count} onClick={share}><Upload/> Share {amount(count)}</button>
  </>}
 </>
}
