import React,{useEffect,useRef,useState} from 'react'
import {Archive,Download} from 'lucide-react'
import type {QAReport} from './qa.ts'
import type {DeliveryProgress,DeliveryScope} from './delivery.ts'
import type {QueueEntry} from './storage.ts'

type SavePicker=(args:{suggestedName:string,types:{description:string,accept:Record<string,string[]>}[]})=>Promise<FileSystemFileHandle>
const size=(n:number)=>(n/1048576).toFixed(1)+' MiB'
type Ready={url?:string,name:string,bytes:number,count:number}
export function DeliveryPanel({report,byId,stale}:{report:QAReport,byId:Map<string,QueueEntry>,stale:boolean}){
 const [scope,choose]=useState<DeliveryScope>('accepted'),[disk,direct]=useState(false)
 const [busy,lock]=useState(false),[step,update]=useState<DeliveryProgress>(),[notice,warn]=useState(''),[ready,set]=useState<Ready>()
 const operation=useRef<AbortController|null>(null)
 const picker=(window as Window&{showSaveFilePicker?:SavePicker}).showSaveFilePicker
 const native=typeof picker==='function'&&window.top===window
 const ids=scope==='accepted'?report.eligibleIds:report.rows.map(r=>r.id)
 const bytes=ids.reduce((sum,id)=>sum+(byId.get(id)?.jpegBytes??0),0)
 const name='kinetic-'+scope+'-'+report.sha256.slice(0,10)+'.kinetic.zip'
 function clear(){set(undefined);warn('');update(undefined)}
 useEffect(()=>()=>{operation.current?.abort()},[])
 useEffect(()=>{if(stale){operation.current?.abort();set(undefined)}},[stale])
 useEffect(()=>()=>{if(ready?.url)URL.revokeObjectURL(ready.url)},[ready])
 async function run(){
  if(operation.current||stale||!ids.length)return
  const controller=new AbortController()
  operation.current=controller
  lock(true);clear()
  try{
   // Invoke the native picker inside the button gesture, before dynamic import.
   const handle=disk&&native?await picker!.call(window,{suggestedName:name,
     types:[{description:'Kinetic ZIP',accept:{'application/zip':['.zip']}}]}):undefined
   const {fileDestination,memoryDestination,writeDelivery}=await import('./delivery.ts')
   controller.signal.throwIfAborted()
   const target=handle?await fileDestination(handle):memoryDestination()
   const out=await writeDelivery(report,scope,target,controller.signal,update)
   if(!controller.signal.aborted)set({name,bytes:out.bytes,count:out.count,url:out.blob?URL.createObjectURL(out.blob):undefined})
  }catch(e){
   if(controller.signal.aborted||(e as Error).name==='AbortError')warn('Export cancelled.')
   else warn((e as Error).message||'Unable to prepare the ZIP. Check storage and rebuild the report.')
  }finally{operation.current=null;lock(false);update(undefined)}
 }
 return <details className="qa-delivery">
  <summary><Archive size={16}/> Package evidence files</summary>
  <p>Includes the matching report plus full take files with images, instructions and notes. The ZIP is unencrypted. Keep it private.</p>
  <div className="row">
   <select aria-label="Evidence ZIP scope" disabled={busy} value={scope} onChange={e=>{choose(e.target.value as DeliveryScope);clear()}}>
    <option value="accepted">Accepted recordings only ({report.eligibleIds.length})</option>
    <option value="all">All records in this report ({report.rows.length})</option>
   </select>
   <span>{size(bytes)} of encoded frames</span>
  </div>
  {scope==='all'&&<p className="qa-warn">Full review copy includes any pending, excluded and simulated records.</p>}
  {!ids.length&&<p>No accepted camera or upload takes. Choose all records to make a review copy.</p>}
  {native&&<label className="check"><input disabled={busy} type="checkbox" checked={disk} onChange={e=>{direct(e.target.checked);clear()}}/> Save directly to a new file for large exports</label>}
  <p>{native&&disk?'Direct save supports ZIPs under 2 GiB. Existing nonempty files are protected.':'Browser download supports compressed ZIPs up to 128 MiB.'}</p>
  <div className="source">
   {busy?<button className="secondary" disabled={step?.stage==='finishing'} onClick={()=>operation.current?.abort()}>Cancel export</button>:
    <button className="secondary" disabled={!ids.length||stale} onClick={run}><Archive/>{disk&&native?'Save ZIP…':ready?'Prepare again':'Prepare ZIP'}</button>}
   {ready?.url&&!stale&&<a className="primary" download={ready.name} href={ready.url}><Download/> Download ZIP · {size(ready.bytes)}</a>}
   {ready&&!ready.url&&<span role="status">Saved {ready.count} takes · {size(ready.bytes)}</span>}
  </div>
  {busy&&<p role="status">{!step?'Preparing…':step.stage==='checking'?'Checking for changes…':step.stage==='finishing'?'Finishing file…':
   'Packed '+step.done+' of '+step.total+' · '+size(step.bytes)}</p>}
  {notice&&<p className="qa-warn" role="alert">{notice}</p>}
 </details>
}
