import {useEffect,useRef,useState} from 'react'
import {Download} from 'lucide-react'
import type {Field} from './field.ts'
import type {Crop} from './cropEvidence.ts'
import {maxJobBytes,type MiningTerms,type JobInput,type MiningStatus} from './miningProtocol.ts'
import {download} from './archive.ts'
import {digest} from './fileDigest.ts'

const phase={wrist:'Checking grip crops',table:'Comparing scenes',instructions:'Checking task labels',neighbors:'Finding similar instructions',validation:'Verifying proposals'}
class RequestError extends Error{constructor(message:string,public code:number){super(message)}}
async function request<T>(action:string,data:object,signal?:AbortSignal):Promise<T>{
 const body=JSON.stringify(data)
 if(new Blob([body]).size>maxJobBytes)throw new RequestError('The evidence exceeds 24 MiB. Prepare a smaller folder.',413)
 const response=await fetch('/api/mining/'+action,{method:'POST',headers:{'content-type':'application/json'},body,signal})
 if(!response.ok)throw new RequestError((await response.json()).error??'Station job unavailable.',response.status)
 return response.json()
}
function read(slot:string){
 try{return sessionStorage.getItem(slot)??''}catch{return ''}
}
function keep(slot:string,id:string){
 try{if(id)sessionStorage.setItem(slot,id);else sessionStorage.removeItem(slot)}
 catch{/* The user may block browser storage. Harvest the result in this dialog. */}
}

type Props={field:Field,images:Crop[],ready:boolean,apply:(f:File)=>Promise<void>,busy:boolean,processing:(value:boolean)=>void}
export default function StationRun({field,images,ready,apply,busy,processing}:Props){
 const source=field.manifestHash!,slot='kinetic.mining/'+source
 const [terms,configure]=useState<MiningTerms>()
 const [limit,price]=useState('1.00'),[share,allow]=useState(false),[spend,approve]=useState(false)
 const [id,select]=useState(()=>read(slot)),[job,show]=useState<MiningStatus>()
 const [submitting,send]=useState(false),[message,fail]=useState(''),[retry,check]=useState(0)
 const mounted=useRef(true)
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])
 const running=!!id&&(!job||job.state==='running'||job.state==='stopping')
 useEffect(()=>{processing(submitting||running);return ()=>processing(false)},[processing,running,submitting])
 useEffect(()=>{
  if(id)return
  const c=new AbortController()
  request<MiningTerms>('terms',{},c.signal).then(t=>{
   configure(t);price(Math.min(1,t.available).toFixed(2))
  }).catch(()=>{if(!c.signal.aborted)fail('The local station is unavailable. Reconnect before starting a job.')})
  return ()=>c.abort()
 },[id,retry])
 useEffect(()=>{
  if(!id||!running||submitting)return
  let timer:number|undefined
  const c=new AbortController()
  const poll=async()=>{
   try{
    const current=await request<MiningStatus>('status',{id,source},c.signal)
    if(c.signal.aborted)return
    show(current)
    if(current.state==='running'||current.state==='stopping')timer=window.setTimeout(poll,950)
   }catch(e){
    if(c.signal.aborted)return
    if(e instanceof RequestError&&e.code===404){
     keep(slot,'');show(undefined);select('')
     fail('This job expired. Prepare a new one to continue.')
    }else fail('Lost contact with the station. Reconnect to check this job before retrying.')
   }
  }
  void poll()
  return ()=>{c.abort();clearTimeout(timer)}
 },[source,id,running,retry,submitting,slot])
 async function submit(live:boolean){
  if(!ready||!terms||submitting||id||busy)return
  if(live&&(!share||!spend||!terms.configured||!valid))return
  fail('');send(true)
  let sent=false
  const token=crypto.randomUUID()
  try{
   const bytes=await field.documents![0].arrayBuffer()
   if(await digest(bytes)!==source)throw new RequestError('The original manifest changed. Reopen it before mining.',422)
   const manifest=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
   const requestData:JobInput={id:token,source,manifest,images,...(live?{mode:'live',share:true,spend:true,limit:Number(limit)} as const:{mode:'cached'} as const)}
   if(!mounted.current)return
   keep(slot,token);sent=true
   const status=await request<MiningStatus>('submit',requestData)
   if(mounted.current){select(token);show(status)}
  }catch(e){
   if(e instanceof RequestError||!sent){
    if(read(slot)===token)keep(slot,'')
    if(mounted.current)fail(e instanceof RequestError?e.message:'Could not read the source recording.')
   }else if(mounted.current)select(token)
  }finally{
   if(mounted.current){send(false);allow(false);approve(false)}
  }
 }
 async function control(cancel:boolean){
  try{
   fail('')
   if(cancel){
    show(await request<MiningStatus>('cancel',{id,source}));check(i=>i+1)
   }else{
    await request('discard',{id,source})
    keep(slot,'');show(undefined);select('');configure(undefined)
   }
  }catch{fail('Unable to reach the station. Check the current job before retrying.')}
 }
 const valid=!!terms&&Number(limit)>=.01&&Number(limit)<=terms.available&&/^\d+(?:\.\d{1,2})?$/.test(limit)
 const complete=job?.state==='done'&&job.sidecar
 return <div className="km-run">
  <h3>Local station</h3>
  {!id&&!submitting&&<>
   <p>The station on this computer receives the manifest and selected JPEGs. The videos stay in your browser.</p>
   <button className="km-outline" disabled={busy||!ready||!terms} onClick={()=>void submit(false)}>Use station cache only</button>
   <p>Rebuild labels from matching cached requests. No calls to Sarvam.</p>
   {terms&&(!terms.configured?<p>To process new recordings, configure the station’s Sarvam key and restart it.</p>:terms.available<=0?<p>The station’s local allowance has been reached.</p>:
    <details><summary>Generate new labels with Sarvam</summary>
     <p>Clef checks the selected crops. Sarvam 105B proposes instructions, Prism checks them and embeddings link similar examples. The station caches responses locally.</p>
     <p>Review every image and task before sending. Anyone sharing this station account may access cached results.</p>
     <label className="km-limit">Job estimate limit (₹)<input type="number" min=".01" step=".01" max={terms.available} value={limit} onChange={e=>{price(e.target.value);approve(false)}}/></label>
     <p>₹{terms.available.toFixed(2)} available under the station estimate. Charges may differ. Failed requests can reserve budget.</p>
     <label><input type="checkbox" checked={share} onChange={e=>allow(e.target.checked)} disabled={!ready}/>I can send these {images.length} crops, source tasks, observations and proposed instructions to Sarvam.</label>
     <label><input type="checkbox" checked={spend} onChange={e=>approve(e.target.checked)} disabled={!valid||!ready}/>I authorize paid calls with this estimate limit.</label>
     <button className="km-primary" disabled={busy||!ready||!share||!spend||!valid} onClick={()=>void submit(true)}>Run with Sarvam</button>
    </details>)}
  </>}
  {submitting&&<p role="status">Validating inputs on this computer…</p>}
  {id&&<div className="km-job">
   <div role="status">{job?(job.mode==='cached'?'Cache only':'Sarvam job')+' · '+(job.state==='running'?phase[job.phase]:job.state==='done'?'Verified':job.state):'Reconnecting…'}</div>
   {job&&<>
    <progress aria-label="Label job progress" value={job.progress} max={job.total}/>
    <p>{job.requests} distinct requests · {job.cached} cached · ₹{job.estimated.toFixed(3)} estimated for completed new requests</p>
    {job.error&&<p role="alert">{job.error}</p>}
   </>}
   {running?<><p>You can close this panel and return in this tab. Stopping cannot undo requests already sent.</p>
    <button className="km-outline" disabled={job?.state==='stopping'} onClick={()=>void control(true)}>Stop job</button></>:<>
    {complete&&<>
     <p>This result expires in 20 minutes. Download the file for reuse or load it here and save a project.</p>
     <button className="km-primary" disabled={busy} onClick={()=>void apply(new File([complete],'kinetic-labels.json'))}>Review proposals</button>
     <button className="km-outline" onClick={()=>download('kinetic-labels.json',complete)}><Download/> Download labels</button>
    </>}
    <button className="km-quiet" disabled={busy} onClick={()=>void control(false)}>{complete?'Discard result':'Clear job'}</button>
   </>}
  </div>}
  {message&&<p role="alert">{message} <button onClick={()=>{fail('');check(i=>i+1)}}>Refresh</button></p>}
 </div>
}
