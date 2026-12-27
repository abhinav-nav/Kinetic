import {useEffect,useRef,useState} from 'react'
import {ArrowRight,ChevronRight,Download,Play} from 'lucide-react'
import type {Dataset} from './desk.ts'
import type {Options,plan} from './training.ts'
import type {fitForecast,OffsetResult} from './commandForecast.ts'
import {forecastJSON,forecastReport,prepareForecast,verifyForecast,type LocalReport} from './forecastReport.ts'
import {download} from './archive.ts'
import {WristStudy,type ForecastView,type StudyControls} from './WristStudy.tsx'
import {wristEvidence,type WristEvidence} from './wristStudy.ts'
import './splitForecast.css'

const count=(n:number)=>n.toLocaleString('en-US')
const amount=(n:number)=>n!==0&&n<.00005?n.toExponential(2):n.toFixed(4)
type Props={
 data:Dataset,options:Options,withMedia:boolean,result:ReturnType<typeof plan>,usable:boolean,oversize:boolean,
 match:()=>void,enable:()=>void,setDraft:(v:boolean)=>void,planView:()=>void,exportView:()=>void,
 controls:StudyControls,setControls:(v:StudyControls)=>void,wrist:(item:WristEvidence)=>void,
 view?:ForecastView,show:(next:ForecastView)=>void,inspect:(row:OffsetResult)=>void,
 save:()=>void,progress:string,error:string
}

function improvement(value:number|null){
 if(value===null)return 'Hold error is near zero'
 if(!value)return 'Ridge and hold are tied'
 const n=Math.abs(value)
 return 'Ridge error is '+(n<.05?'under 0.1':n.toLocaleString('en-US',{maximumFractionDigits:1}))+'% '+(value>0?'lower':'higher')
}
function Comparison({score}:{score:OffsetResult}){
 const {ridge,hold,reductionPct}=score
 const max=Math.max(ridge,hold,1e-10)
 return <div className="sf-result">
  <div className="sf-comp"><b>{improvement(reductionPct)}</b><span>Lower is better</span></div>
  {([['Hold',hold],['Ridge',ridge]] as const).map(([label,val])=><div key={label} className="sf-bar">
   <span>{label}</span><i><i style={{width:(val/max*100)+'%'}}/></i><b>{amount(val)}</b>
  </div>)}
 </div>
}

function Verification({report}:{report:LocalReport}){
 const file=useRef<HTMLInputElement>(null)
 const [status,set]=useState<{error?:boolean,text:string}>()
 const [busy,check]=useState(false)
 const draft=report.datasets.local.draft
 async function compare(f:File){
  check(true);set(undefined)
  try{
   const n=await verifyForecast(report,f)
   set({text:'Split and all '+n+' offsets match the local fit.'})
  }catch(e){set({error:true,text:e instanceof Error?e.message:'Cannot read this file.'})}
  finally{check(false)}
 }
 return <details className="sf-verify">
  <summary>Verify the forecast · {report.datasets.local.manifestSha256.slice(0,12)}</summary>
  <p>Compare a saved report with this run. Kinetic checks the manifest hash, window counts, group scores and frame references at every offset.</p>
  <input hidden ref={file} aria-label="Forecast report" type="file" accept=".json" onChange={e=>{
   const f=e.target.files?.[0];e.target.value='';if(f)void compare(f)
  }}/>
  <button disabled={busy} onClick={()=>file.current?.click()}>{busy?'Checking…':'Check report'}</button>
  {status&&<p role={status.error?'alert':'status'}>{status.text}</p>}
  <p>For an independent check, extract the ZIP, place the report beside forecast.py and run the following command with NumPy installed.</p>
  <code>python3 forecast.py .{draft?' --allow-draft':''} --check kinetic-forecast.json</code>
  <p>The report includes dataset and run identifiers, episode numbers and command measurements. It omits images and review notes.</p>
 </details>
}

function Results({view,show,inspect,save,progress,error,study,fitting}:Required<Pick<Props,'view'|'show'|'inspect'|'save'|'progress'|'error'>>&{study:React.ReactNode,fitting:boolean}){
 const {report,step}=view
 const r=report.datasets.local
 const row=r.scores.find(v=>v.step===step)!
 const w=row.worst
 const unit=r.groupUnit==='episode'?'episode':r.groupUnit==='recording'?'recording':'group'
 return <>
  <div className="sf-steps" role="group" aria-label="Forecast offset">
   {r.scores.map(s=><button key={s.step} disabled={fitting} aria-pressed={s.step===step} onClick={()=>show({...view,step:s.step})}>
    +{s.step} {s.step===1?'frame':'frames'}<span>{Math.round(s.step*1000/r.fps)} ms</span>
   </button>)}
  </div>
  {study}
  {view.study&&<div className="ws-baseline">Current split · Ridge vs. hold</div>}
  <Comparison score={row}/>
  <p>Mean absolute error in training standard deviations. Each {unit} has equal weight.</p>
  <details className="sf-groups"><summary>By {unit} · Ridge had lower error in {row.groupsImproved} of {row.validationGroups}</summary>
   <p>{count(row.trainWindows)} windows from {row.trainGroups} training {unit}{row.trainGroups===1?'':'s'} · {count(row.validationWindows)} validation windows</p>
   <table><thead><tr><th>Episodes</th><th>Windows</th><th>Hold</th><th>Ridge</th></tr></thead>
    <tbody>{row.groups.map(g=><tr key={g.episodes.join(',')}><td>{g.episodes.join(', ')}</td><td>{count(g.windows)}</td>
     <td>{amount(g.hold)}</td><td>{amount(g.ridge)}</td></tr>)}</tbody>
   </table>
   <p>Counts use complete histories with a previous command and a real target at this offset. Training and validation are kept separate.</p>
  </details>
  <button className="sf-inspect" onClick={()=>inspect(row)} aria-label={'Inspect forecast in episode '+w.episode}>
   <span><b>Largest miss · Episode {w.episode}</b><span>F{w.anchor} → F{w.target} · {w.channel}</span></span><ChevronRight/>
  </button>
  <p>This window has the highest average error across channels. Inspect the motion before changing a review.</p>
  <div className="sf-actions">
   <button onClick={save} className="sf-primary"><Download/>Download {r.draft?'draft':'split'} ZIP</button>
   <button onClick={()=>download('kinetic-forecast.json',forecastJSON(report))}>Report JSON</button>
  </div>
  <Verification report={report}/>
  {progress&&<p role="status">{progress} · Close this dialog to cancel.</p>}
  {error&&<p role="alert">{error}</p>}
 </>
}

export function SplitForecast(props:Props){
 const {data,options,withMedia,result,usable,oversize,enable,setDraft,planView,exportView,view,show}=props
 const [busy,run]=useState<'regular'|'compare'>(),[problem,fail]=useState(''),[studyError,studyFail]=useState('')
 const running=useRef<AbortController|null>(null)
 useEffect(()=>()=>running.current?.abort(),[])
 function cancel(){running.current?.abort();running.current=null;run(undefined)}
 async function fit(exclude?:number[]){
  if(running.current)return
  const job=new AbortController()
  running.current=job
  run(exclude?'compare':'regular');fail('');studyFail('')
  try{
   const prepared=await prepareForecast(data,options,withMedia)
   job.signal.throwIfAborted()
   const worker=new Worker(new URL('./forecastWorker.ts',import.meta.url),{type:'module'})
   const result=await new Promise<ReturnType<typeof fitForecast>>((resolve,reject)=>{
    job.signal.addEventListener('abort',()=>{worker.terminate();reject(job.signal.reason)},{once:true})
    worker.onmessage=({data})=>data.result?resolve(data.result):reject(Error(data.error||'Check the selected motion.'))
    worker.onerror=e=>{e.preventDefault();reject(Error('The forecast worker could not run. Reopen this release and try again.'))}
    worker.onmessageerror=()=>reject(Error('The forecast result was unreadable.'))
    worker.postMessage({input:prepared.input,exclude})
   }).finally(()=>worker.terminate())
   if(job.signal.aborted)return
   show({report:forecastReport(prepared,result.baseline),step:view?.step??result.baseline.scores.at(-1)!.step,
    study:exclude?{minimum:props.controls.minimum,scores:result.comparison}:undefined})
  }catch(e){if(!job.signal.aborted)(exclude?studyFail:fail)(e instanceof Error?e.message:'The forecast could not run.')}
  finally{if(running.current===job){running.current=null;run(undefined)}}
 }
 const shape=options.windows
 const ready=options.semantic&&!!shape
 const noGroups=data.field!.pack.episodes.some(c=>!c.source)
 const study=ready&&shape&&result.rows>0?<>{result.validation>0&&<button className="gm-open" disabled={!!busy} onClick={props.match}>Compare grip paths <ArrowRight/></button>}<WristStudy evidence={wristEvidence(data,result)} view={view}
  ready={!oversize&&shape.horizon>=2&&usable} controls={props.controls} setControls={v=>{studyFail('');props.setControls(v)}}
  busy={!!busy} fitting={busy==='compare'} error={studyError} run={fit} cancel={cancel} inspect={props.wrist}/></>:null
 return <section className="sf-panel" aria-label="Motion forecast">
  <fieldset disabled={!!props.progress}>
   <div className="sf-head"><b>Motion forecast</b>{ready&&<span data-draft={!!result.pending}>{result.pending?'Draft · '+result.pending+' pending':'Confirmed only'}</span>}</div>
   {ready&&shape&&<div className="sf-meta">{result.train} train · {result.validation} validation · {count(result.rows)} rows
    <div>{shape.history} state {shape.history===1?'frame':'frames'} · {shape.horizon} action steps · {options.trim?'Trimmed':'Full length'}{withMedia?' · ZIP with clips':''}</div>
   </div>}
   {noGroups&&<p className="sf-warning">Some source IDs are missing. Check for shared runs between episodes before interpreting this result.</p>}
   {view?<Results {...props} view={view} study={study} fitting={!!busy}/>:<>
    <p>Compare grip paths across the split or predict commands on held-out recordings. Test whether stricter Sarvam wrist scores help that prediction.</p>
    {!ready?<button className="sf-primary" onClick={enable}>Use training labels and arrays <ArrowRight/></button>:<>
     <label><input type="checkbox" checked={options.pending} onChange={e=>setDraft(e.target.checked)} disabled={!!busy}/>
      <span>Include unreviewed episodes as a draft<small>Flagged, blocked, excluded and unsupported labels stay out.</small></span></label>
     {oversize||shape.horizon<2?<><p>Choose 2–64 action steps and keep arrays under 64 MiB.</p>
      <button className="sf-primary" onClick={exportView}>Edit export settings <ArrowRight/></button></>:!usable?<><p>Both partitions need a complete motion window. Review more episodes or shorten the history and action steps.</p>
      <button className="sf-primary" onClick={planView}>Find eligible reviews <ArrowRight/></button></>:busy==='regular'?
       <button className="sf-primary" onClick={cancel}>Cancel forecast</button>:
       <button className="sf-primary" disabled={!!busy} onClick={()=>fit()}><Play/>Run forecast</button>}
     {busy==='regular'&&<p role="status">Fitting and checking held-out commands…</p>}
     {problem&&<p role="alert">{problem}</p>}
     {study}
    </>}
    <p>Runs on this device. Only robot states and prior commands are used for prediction. This does not test grasp success or a deployed policy.</p>
   </>}
  </fieldset>
 </section>
}
