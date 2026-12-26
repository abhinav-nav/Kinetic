import React,{useEffect,useRef,useState} from 'react'
import {FileCheck2,Files,FolderCheck,Download} from 'lucide-react'
import {maxReportSize,readQAReport,type QAReport} from './qa.ts'
import {download} from './archive.ts'
import {verifyFiles,type DeliveryCheck} from './reconcile.ts'

export function VerifyPanel(){
 const [report,set]=useState<QAReport>(),[files,select]=useState<File[]>([])
 const [busy,lock]=useState(false),[message,notify]=useState(''),[count,update]=useState(0)
 const [result,show]=useState<DeliveryCheck>(),[limited,limit]=useState(false)
 const running=useRef<AbortController|null>(null)
 useEffect(()=>()=>{running.current?.abort()},[])
 function reset(){notify('');show(undefined);update(0)}
 async function load(file:File){
  lock(true);reset();set(undefined);limit(false);select([])
  try{
   if(file.size>maxReportSize)throw Error('Select a QA JSON report up to 16 MiB.')
   set(await readQAReport(await file.text()))
  }catch{notify('Report unreadable. Select the original review.qa.json from the extracted ZIP.')}
  finally{lock(false)}
 }
 async function run(){
  if(!report||busy||!files.length)return
  lock(true);reset()
  const controller=new AbortController()
  running.current=controller
  try{
   const check=await verifyFiles(report,files,limited,{signal:controller.signal,progress:update})
   if(!controller.signal.aborted)show(check)
  }catch{notify(controller.signal.aborted?'Verification cancelled.':'Could not check this delivery.')}
  finally{running.current=null;lock(false)}
 }
 const expected=report&&(limited?report.eligibleIds.length:report.rows.length)
 return <details className="qa-delivery qa-verify" onToggle={e=>{if(!e.currentTarget.open)running.current?.abort()}}>
  <summary><FolderCheck size={17}/> Verify a received delivery</summary>
  <p>Extract the ZIP first. Select its review.qa.json and all the .kinetic.json files inside evidence. The check runs locally and leaves your queue unchanged.</p>
  <div className="source">
   <label className="secondary"><FileCheck2/> Choose report<input type="file" accept=".json,application/json" disabled={busy} onChange={e=>{
    const file=e.target.files?.[0];e.target.value='';if(file)void load(file)
   }}/></label>
   {report&&<label className="secondary"><Files/> Choose evidence<input type="file" multiple accept=".json,application/json" disabled={busy} onChange={e=>{
    const chosen=Array.from(e.target.files??[]);e.target.value='';if(chosen.length){reset();select(chosen)}
   }}/></label>}
  </div>
  {report&&<>
   <p>{files.length} files selected · {expected} expected · Report {report.sha256.slice(0,12)}…</p>
   {report.eligibleIds.length>0&&report.eligibleIds.length!==report.rows.length&&
    <label className="check"><input type="checkbox" checked={limited} disabled={busy} onChange={e=>{reset();limit(e.target.checked)}}/> Check only the accepted recordings listed in this report</label>}
   <div className="source">
    {busy?<button className="secondary" onClick={()=>running.current?.abort()}>Cancel · {count}/{files.length}</button>:
     <button className="secondary" disabled={!files.length} onClick={run}>Verify evidence</button>}
    {result&&<button className="secondary" onClick={()=>download('kinetic-'+result.reportSha256.slice(0,10)+'.qa-check.json',JSON.stringify(result,null,2))}><Download/> Save check</button>}
    {!busy&&<button className="sub" onClick={()=>{reset();set(undefined);select([]);limit(false)}}>Clear</button>}
   </div>
  </>}
  {message&&<p role="alert" className="qa-warn">{message}</p>}
  {result&&<div role="status" className={result.ok?'qa-changes':'qa-warn'}>
   <strong>{result.ok?'Files match the report':'Delivery needs attention'} · {result.matched}/{result.expected} matched</strong>
   {(['changed','missing','extra','duplicate'] as const).map(key=>result[key].length>0&&<p key={key}>
    {key.toUpperCase()} · {result[key].map(x=>x.slice(0,8)).join(' · ')}
   </p>)}
   {!!result.unreadable&&<p>Unreadable file positions · {result.unreadablePositions.join(', ')}</p>}
   <p>Checksums and motion decisions are checked against this report. A match cannot establish who captured the scene.</p>
  </div>}
 </details>
}
