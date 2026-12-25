import React,{useEffect,useRef,useState} from 'react'
import {ArrowRight,Download,Files,Square,Upload} from 'lucide-react'
import {download,type Take} from './archive.ts'
import type {Command} from './domain.ts'
import {confirmed,maxClips,runBatch,type BatchProgress,type BatchReport,type BatchRow} from './batch.ts'
import {auditTake} from './forensics.ts'
import {readVideo} from './video.ts'
import {recognizeClip,type Clip} from './preflight.ts'
import './batch.css'

type Props={
 command?:Command,clips:Record<Clip,string>,running:boolean,lock:(value:boolean)=>void,
 open:(id:string)=>void,save:(take:Take)=>Promise<void>
}
const labels={hold:'Hold',inspect:'Inspect',review:'Review',duplicate:'Duplicate',error:'Failed',stopped:'Stopped'}
export function BatchPanel({command,clips,running,lock,open,save}:Props){
 const [files,choose]=useState<File[]>([]),[simulated,simulate]=useState(false),[demo,example]=useState(false)
 const [rows,update]=useState<BatchRow[]>([]),[report,result]=useState<BatchReport>()
 const [step,progress]=useState<BatchProgress>(),[notice,warn]=useState(''),[loading,load]=useState(false)
 const ref=useRef<HTMLVideoElement>(null),job=useRef<AbortController|null>(null)
 useEffect(()=>{
  const stop=()=>job.current?.abort()
  const hide=()=>{if(document.hidden)stop()}
  document.addEventListener('visibilitychange',hide)
  window.addEventListener('pagehide',stop)
  return ()=>{stop();document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',stop)}
 },[])
 function pick(selection:File[],fixture=false){
  if(selection.length>maxClips){warn('Select at most '+maxClips+' clips at a time.');return}
  choose(selection);simulate(fixture);example(fixture);warn('');update([]);result(undefined);progress(undefined)
 }
 async function samples(){
  load(true);warn('')
  try{
   const selection=await Promise.all((['clean','bump','detour'] as const).map(async k=>{
    const r=await fetch(clips[k])
    if(!r.ok)throw Error()
    return new File([await r.blob()],k+'.mp4',{type:'video/mp4'})
   }))
   pick(selection,true)
  }catch{warn('Could not load the training examples. Reload the local station.')}
  finally{load(false)}
 }
 async function start(){
  if(job.current||!confirmed(command)||!ref.current||document.hidden)return
  const video=ref.current,controller=new AbortController()
  job.current=controller
  lock(true);warn('');update([]);result(undefined)
  try{
   const data=await runBatch(files,command,simulated,controller.signal,{
    example:async f=>!!await recognizeClip(f,clips),
    read:(file,signal,progress)=>readVideo(video,file,signal,progress),
    audit:(take,signal,progress)=>auditTake(take,{signal,progress}),save,progress,
    complete:row=>update(current=>[...current,row])
   })
   result(data)
   if(data.summary.stopped)warn('Processing stopped. Completed takes remain in Review.')
  }catch{warn('Could not run the batch. Check the selection and instruction.')}
  finally{job.current=null;progress(undefined);lock(false)}
 }
 const saved=report?report.summary.uploads.saved+report.summary.simulations.saved:0
 return <section className="panel batch">
  <div className="row"><h3><Files size={20}/> Video batch</h3><small>LOCAL · UP TO {maxClips}</small></div>
  <p>Check one instruction for a set of transfers. Use consented clips from the same aligned overhead view, up to 12 seconds and 64 MiB each. Video audio is ignored.</p>
  <div className="source batch-source">
   {!running&&!report&&<>
    <label className="secondary"><Upload/> Choose videos<input multiple type="file" accept="video/*" disabled={loading} onChange={e=>{
     const selection=Array.from(e.target.files??[])
     if(selection.length)pick(selection)
     e.target.value=''
    }}/></label>
    <button className="sub" disabled={loading} onClick={samples}>Try three synthetic clips</button>
   </>}
   {!!files.length&&!running&&<button className="sub" onClick={()=>pick([])}>{report?'New batch':'Clear'}</button>}
  </div>
  {!files.length&&<div className="batch-empty"><Files size={29}/><h3>Analyze a set of clips</h3>
   <p>Each clip gets a motion verdict and an independent visual check. Completed clips enter the review queue. You decide what to approve.</p>
   <p>For the demo, use red to blue. The examples include a displaced camera and a wrong first move.</p>
  </div>}
  {!!files.length&&!report&&!running&&<>
   <label className="check"><input type="checkbox" checked={simulated} disabled={demo} onChange={e=>simulate(e.target.checked)}/> Mark this whole batch as simulated</label>
   <p>{demo?'Demo clips always stay out of the accepted index.':'Bundled examples are detected automatically. Separate other simulations from real uploads.'}</p>
  </>}
  <video ref={ref} muted playsInline disablePictureInPicture aria-label="File under analysis" hidden={!running||step?.stage!=='Reading motion'}/>
  {running&&<div className="batch-run">
   <div role="status">Clip {step?.item??1} of {files.length} · {step?.stage??'Preparing'} {step&&step.fraction>0&&Math.round(step.fraction*100)+'%'}</div>
   <progress aria-label="Clips completed" max={files.length} value={rows.length}/>
   <button className="secondary" onClick={()=>job.current?.abort()}><Square/> Stop batch</button>
  </div>}
  {notice&&<p role="alert" className="warning">{notice}</p>}
  {report&&<div className="batch-report">
   <strong>{saved} of {files.length} saved · {report.task.object} → {report.task.bin}</strong>
   <p>Uploads {report.summary.uploads.saved} · Simulations {report.summary.simulations.saved} · Duplicates {report.summary.duplicates} · Failed {report.summary.errors} · Stopped {report.summary.stopped}</p>
   <div className="batch-source">
    {saved>0&&<button className="primary" onClick={()=>open(report.id)}>Review this batch <ArrowRight/></button>}
    <button className="secondary" onClick={()=>download('batch-'+report.id+'.json',JSON.stringify(report,null,2))}><Download/> Triage report</button>
   </div>
   <p>Save this report before leaving. It omits filenames, instruction text and media. Approval requires a separate human review.</p>
  </div>}
  {!!files.length&&!running&&!report&&<>
   <button className="primary" disabled={!confirmed(command)||loading} onClick={start}>Confirm &amp; run {files.length} {files.length===1?'clip':'clips'} <ArrowRight/></button>
   <p>{confirmed(command)?'Applies '+command.task.object+' → '+command.task.bin+' to every clip. Keep this tab visible.':'Check the task to enable processing.'}</p>
  </>}
  <ol className="batch-items">{files.map((file,i)=>{
   const row=rows[i]
   return <li key={i}>
    <div className="row"><b>{i+1}. {file.name}</b><span className={row?.state??''}>{row?labels[row.state]:step?.item===i+1?'Running':'Queued'}</span></div>
    <p>{row?(row.origin?(row.origin==='test'?'Simulation':'Upload')+' · ':'')+row.message:(file.size/1048576).toFixed(2)+' MiB'}</p>
   </li>
  })}</ol>
  {files.length>0&&<p>Real-time playback uses a 16:9 center crop. Use Single take for perspective calibration. Leaving the tab stops unsaved work.</p>}
 </section>
}
