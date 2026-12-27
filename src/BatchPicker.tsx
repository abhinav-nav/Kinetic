import {useEffect,useRef,useState,type ReactNode} from 'react'
import {ChevronLeft,ChevronRight,FolderOpen,Layers3} from 'lucide-react'
import type {Snapshot} from './snapshot.ts'
import {batches,fitsProject,recordings,selectBatch,type Batch,type Recording} from './recordingBatches.ts'

type Props={files:File[],original:Snapshot,locked:boolean,local:boolean,manual:ReactNode,
 change:(s?:Snapshot)=>void,wait:(busy:boolean)=>void}
type Plan={pages:Batch[],position:number,size:number,groups:Recording[]}
const count=(n:number)=>n.toLocaleString('en-US')
const localIndex=import.meta.env.MODE==='web'?null:()=>import('./prepareClient.ts')

export function BatchPicker({files,original,locked,local,manual,change,wait}:Props){
 const [opened,open]=useState(false)
 const [plan,show]=useState<Plan>()
 const [error,report]=useState(''),[busy,setBusy]=useState(false)
 const [target,find]=useState('')
 const input=useRef<HTMLInputElement>(null)
 const active=useRef<AbortController|null>(null)
 const large=!fitsProject(original)
 useEffect(()=>()=>active.current?.abort(),[])
 if(original.issues.length||original.episodes===1&&!large)return null
 function apply(next:Plan){
  report('')
  find('')
  show(next)
  change(selectBatch(files,original,next.pages[next.position]))
  wait(false)
 }
 function reset(){
  active.current?.abort()
  active.current=null
  open(false);show(undefined);change();wait(false);setBusy(false);report('');find('')
 }
 async function load(file?:File){
  if(locked||active.current)return
  const controller=new AbortController()
  active.current=controller
  setBusy(true);report('')
  try{
   let catalog:unknown
   if(file){
    if(!file.size||file.size>2*1024**2)throw Error('Choose an index JSON up to 2 MiB.')
    catalog=JSON.parse(await file.text())
   }else if(original.format==='v3.0'&&local&&localIndex){
    const reader=await localIndex()
    catalog=await reader.readCatalog(files,original,controller.signal)
   }
   const groups=await recordings(files,original,catalog)
   if(!controller.signal.aborted){
    const size=groups.length>10?10:1
    apply({groups,size,position:0,pages:batches(groups,size)})
   }
  }catch(e){
   if(!controller.signal.aborted)report(e instanceof Error&&e.name==='Error'?e.message:'Could not read the episode index. Check this folder or try the offline converter.')
  }finally{
   if(!controller.signal.aborted){active.current=null;setBusy(false)}
  }
 }
 if(!opened)return <div className="raw-scope" data-large={large}>
  <span>{large?'Prepare this folder in batches of up to 25,000 rows and 500 episodes.':'All recordings selected'}</span>
  <button disabled={locked} onClick={()=>{
   open(true);wait(true)
   if(original.format==='v2.1')void load()
  }}><Layers3 size={16}/>Choose recordings</button>
 </div>
 const page=plan?.pages[plan.position]
 return <section aria-label="Recording selection" className="raw-batch">
  <div className="raw-sub">
   <h3>{plan?'Batch '+count(plan.position+1)+' of '+count(plan.pages.length):'Choose recordings'}</h3>
   <button disabled={locked} onClick={reset}>{plan&&!large?'Use full folder':'Cancel selection'}</button>
  </div>
  {plan&&page?<fieldset disabled={locked}>
   <div className="batch-paging">
    <label>Recordings per batch
     <select value={plan.size} onChange={e=>{
      const size=Number(e.target.value),pages=batches(plan.groups,size)
      const position=pages.findIndex(p=>p.cuts.includes(page.cuts[0]))
      apply({...plan,size,pages,position})
     }}>{[1,2,5,10,25,50,100,250,500].filter(n=>n<=plan.groups.length).map(n=><option key={n}>{n}</option>)}</select>
    </label>
    <div>
     <button aria-label="Previous batch" disabled={!plan.position} onClick={()=>apply({...plan,position:plan.position-1})}><ChevronLeft size={17}/></button>
     <button aria-label="Next batch" disabled={plan.position===plan.pages.length-1} onClick={()=>apply({...plan,position:plan.position+1})}>Next<ChevronRight size={17}/></button>
    </div>
   </div>
   <div className="batch-summary" role="status">
    <b>{count(page.groups)} of {count(plan.groups.length)} recordings</b> · {count(page.cuts.length)} {page.cuts.length===1?'episode':'episodes'} · {count(page.rows)} rows
   </div>
   <div className="batch-ids">Episode IDs {page.cuts.map(c=>c.id).join(', ')}</div>
   <p>{page.cuts.length>page.groups?'Linked cuts stay together. ':''}Each recording appears in one batch at this size. Save each batch as a separate project.</p>
   <form onSubmit={e=>{
    e.preventDefault()
    const position=/^\d{1,10}$/.test(target)?plan.pages.findIndex(p=>p.cuts.some(c=>c.id===Number(target))):-1
    if(position===-1)report('Enter an original episode ID from this folder.')
    else apply({...plan,position})
   }}>
    <input aria-label="Episode ID" inputMode="numeric" placeholder="Episode ID" value={target} maxLength={10} onChange={e=>{find(e.target.value);report('')}}/>
    <button type="submit">Find batch</button>
   </form>
  </fieldset>:busy?<p role="status">Checking the episode index…</p>:original.format==='v3.0'?<>
   <p>LeRobot v3.0 stores episode boundaries in Parquet. Read the index to keep recordings together and find the camera files for each batch.</p>
   {local&&<><p>Only info.json and the episode index go to the station on this computer.</p>
    <button onClick={()=>void load()} className="batch-read">Read local index</button></>}
   <details open={!local}><summary>Use an offline index</summary>
    {manual}
    <input hidden ref={input} aria-label="Recording index JSON" type="file" accept=".json" onChange={e=>{
     const file=e.target.files?.[0];e.target.value=''
     if(file)void load(file)
    }}/>
    <button onClick={()=>input.current?.click()}><FolderOpen size={16}/>Open index JSON</button>
   </details>
  </>:null}
  {error&&<p role="alert">{error}</p>}
 </section>
}
