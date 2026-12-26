import React,{useEffect,useRef,useState} from 'react'
import {ClipboardCheck,Download,FileCheck2,Printer,RefreshCw} from 'lucide-react'
import {compareReports,createQAReport,readQAReport,maxReportSize,type QAReport} from './qa.ts'
import {qaHtml} from './qaHtml.ts'
import {download} from './archive.ts'
import {DeliveryPanel} from './DeliveryPanel.tsx'
import type {QueueEntry} from './storage.ts'
import './qa.css'

export function QAPanel({scope,takes}:{scope:string,takes:QueueEntry[]}){
 const [report,set]=useState<QAReport>(),[error,warn]=useState(''),[busy,working]=useState(false)
 const [comparison,show]=useState<ReturnType<typeof compareReports>>()
 const job=useRef<AbortController|null>(null)
 useEffect(()=>()=>{job.current?.abort()},[])
 async function build(){
  const controller=new AbortController()
  job.current?.abort();job.current=controller
  working(true);warn('');set(undefined);show(undefined)
  try{
   const data=await createQAReport(scope||null,controller.signal)
   if(!controller.signal.aborted)set(data)
  }catch(e){if(!controller.signal.aborted)warn((e as Error).message)}
  finally{if(job.current===controller){working(false);job.current=null}}
 }
 async function compare(file:File){
  if(!report)return
  warn('');show(undefined)
  try{
   if(file.size>maxReportSize)throw Error('Select a QA report up to 16 MiB.')
   const prior=await readQAReport(await file.text())
   show(compareReports(prior,report))
  }catch(e){warn((e as Error).message)}
 }
 const name='kinetic-'+report?.sha256.slice(0,10)+'.qa'
 const byId=new Map(takes.map(t=>[t.id,t]))
 const stale=report&&(report.rows.length!==takes.length||report.rows.some(r=>{
  const t=byId.get(r.id)
  return !t||t.review!==r.review||t.evidenceSha256!==undefined&&t.evidenceSha256!==r.evidenceSha256
 }))
 const gaps=report?.batches.filter(b=>b.absent.length)??[]
 if(!takes.length)return null
 return <section className="qa-panel" aria-label="Review report">
  <div className="row">
   <div><h3><ClipboardCheck size={18}/> Review report</h3>
    <p>Checks all saved evidence in {scope?'this batch':'the station'}, across all review states.</p></div>
   {busy?<button className="secondary" onClick={()=>job.current?.abort()}>Cancel check</button>:
    <button className="secondary" onClick={build}>{report?<RefreshCw/>:<FileCheck2/>}{report?'Rebuild report':'Check & prepare'}</button>}
  </div>
  {busy&&<p role="status">Validating records, replaying motion and checking file digests…</p>}
  {error&&<p role="alert" className="qa-warn">{error}</p>}
  {report&&<div className="qa-result">
   <div className="row"><strong>{report.eligibleIds.length} accepted camera or upload takes</strong>
    <small>{new Date(report.created).toLocaleString()}</small></div>
   {stale&&<p role="status" className="qa-warn">The queue has changed. Rebuild to include the latest decisions.</p>}
   <div className="scroll"><table>
    <thead><tr><th>Source</th><th>Saved</th><th>Pending</th><th>Accepted</th><th>Excluded</th><th>Audit holds</th></tr></thead>
    <tbody>{[report.recorded,report.simulations].map((s,i)=><tr key={i}><td>{i?'Simulated':'Camera + uploads'}</td>
     <td>{s.total}</td><td>{s.pending}</td><td>{s.accepted}</td><td>{s.excluded}</td><td>{s.auditHolds}</td></tr>)}</tbody>
   </table></div>
   <p>{report.rows.length-report.uncheckedHistory} of {report.rows.length} bundle checksums matched saved values. {report.uncheckedHistory>0&&'Older records without a saved checksum are marked first check.'} Simulations never enter the accepted index.</p>
   {report.missingParents.length>0&&<p className="qa-warn">{report.missingParents.length} retry links have no parent in this selection.</p>}
   {report.recorded.repeatedInputs>0&&<p className="qa-warn">{report.recorded.repeatedInputs} repeated upload files across batches. Check for duplicates before release.</p>}
   {gaps.map(b=><p className="qa-warn" key={b.id}>Batch {b.id.slice(0,7)} has {b.saved} of {b.total} clips. Missing positions {b.absent.join(', ')}. Consult the original triage report.</p>)}
   <div className="source">
    <button className="secondary" onClick={()=>download(name+'.json',JSON.stringify(report))}><Download/> QA JSON</button>
    <button className="secondary" onClick={()=>download(name+'.html',qaHtml(report),'text/html')}><Printer/> Printable HTML</button>
    <label className="secondary">Compare earlier report<input type="file" accept=".qa.json,application/json" onChange={e=>{
     const file=e.target.files?.[0];e.target.value=''
     if(file)void compare(file)
    }}/></label>
   </div>
   {comparison&&<div className="qa-changes" role="status">
    <strong>{comparison.unchanged} unchanged · {comparison.added.length} new · {comparison.changed.length} changed · {comparison.missing.length} absent</strong>
    {(['added','changed','missing'] as const).map(key=>comparison[key].length>0&&<p key={key}>{key.toUpperCase()} &nbsp; {comparison[key].map(id=>id.slice(0,8)).join(' · ')}</p>)}
   </div>}
   <p>Reports omit images, audio, instruction text and notes. They retain identifiers and checksums. To print, open the downloaded HTML.</p>
   <DeliveryPanel key={report.sha256} report={report} byId={byId} stale={!!stale}/>
  </div>}
 </section>
}
