import {useLayoutEffect,useRef} from 'react'
import {ChevronDown,ChevronRight,Download} from 'lucide-react'
import type {CutoffScore} from './commandForecast.ts'
import type {LocalReport} from './forecastReport.ts'
import {wristImpact,wristReport,type WristEvidence} from './wristStudy.ts'
import {download} from './archive.ts'
import verifier from '../scripts/semantic/wrist_study.py?raw'

export type StudyControls={open:boolean,minimum:number}
export type ForecastView={report:LocalReport,step:number,study?:{minimum:number,scores:CutoffScore[]}}
const count=(n:number)=>n.toLocaleString('en-US')
function delta(n:number|null){
 if(n===null)return 'Current error near zero'
 if(n===0)return 'Same error'
 return (Math.abs(n)<.001?'<0.001':Math.abs(n).toFixed(3))+'% '+(n<0?'lower':'higher')+' error'
}
function Paired({row,unit}:{row:CutoffScore,unit:string}){
 return <div className="ws-result">
  <div className="sf-comp" role="status"><b>{delta(row.relativeChangePct)}</b><span>+{row.step} · {count(row.validationWindows)} fixed validation windows</span></div>
  <table aria-label="Current and stricter forecasts">
   <thead><tr><th>Ridge</th><th>Current</th><th>Stricter</th></tr></thead>
   <tbody>
    <tr><td>Train windows</td><td>{count(row.trainWindows)}</td><td>{count(row.keptWindows)}</td></tr>
    <tr><td>Train groups</td><td>{row.trainGroups}</td><td>{row.keptGroups}</td></tr>
    <tr><td><abbr title="Mean absolute error on held-out commands in original training standard deviations">Val. MAE</abbr></td><td><b>{row.current.toFixed(7)}</b></td><td><b>{row.stricter.toFixed(7)}</b></td></tr>
   </tbody>
  </table>
  <details><summary>By {unit} · {row.better} better · {row.worse} worse · {row.validationGroups-row.better-row.worse} tied</summary>
   <table aria-label="Paired validation errors">
    <thead><tr><th>Episodes</th><th>Current</th><th>Stricter</th></tr></thead>
    <tbody>{row.groups.map(g=><tr key={g.episodes.join(',')}><td>{g.episodes.join(', ')}</td><td>{g.current.toFixed(7)}</td><td>{g.stricter.toFixed(7)}</td></tr>)}</tbody>
   </table>
   <p>Both ridge fits use the same validation frames. We measure mean absolute error in the original training standard deviations. Each {unit} has equal weight.</p>
  </details>
 </div>
}

function Sources({items,inspect,title}:{items:WristEvidence[],inspect:(e:WristEvidence)=>void,title:string}){
 if(!items.length)return null
 return <details className="ws-sources">
  <summary>{title} · {items.length}</summary>
  <div>{items.map(item=>{
   const {weakest:w,episode,rows}=item
   return <button key={episode} onClick={()=>inspect(item)}
    aria-label={'Inspect wrist for episode '+episode+' at episode '+w.episode+' frame '+w.frame}>
    <span><b>Ep {episode} · {item.kind}</b><small>{count(rows)} rows</small></span>
    <span><b>{w.color} · {w.score.toFixed(5)}</b><small>{episode!==w.episode?'Prior ep '+w.episode+' · ':''}F{w.frame}</small></span><ChevronRight/>
   </button>
  })}</div>
 </details>
}

type Props={
 evidence:WristEvidence[],view?:ForecastView,controls:StudyControls,setControls:(v:StudyControls)=>void,
 ready:boolean,busy:boolean,fitting:boolean,error:string,run:(exclude:number[])=>void,
 cancel:()=>void,inspect:(item:WristEvidence)=>void
}
export function WristStudy({evidence,view,controls,setControls,ready,busy,fitting,error,run,cancel,inspect}:Props){
 const {open,minimum}=controls
 const root=useRef<HTMLElement>(null)
 const {study}=view??{}
 const impact=wristImpact(evidence,minimum)
 const {omitted,retained,rows,exclude}=impact
 const training=evidence.filter(e=>e.split==='train')
 const remaining=training.length-omitted.length
 const recoveries=training.filter(e=>e.kind==='recovery').length
 const lost=omitted.filter(e=>e.kind==='recovery').length
 const row=study?.minimum===minimum?study.scores.find(r=>r.step===view?.step):undefined
 const group=view?.report.datasets.local.groupUnit
 useLayoutEffect(()=>{
  if(open){
   const target=study?root.current?.closest('.sf-panel')?.querySelector('.sf-steps'):undefined
   if(target)target.scrollIntoView({block:'start'})
   else root.current?.scrollIntoView({block:'nearest'})
  }
 },[open,study])
 if(!evidence.length)return null
 return <section ref={root} className="ws" aria-label="Wrist score study">
  <button className="ws-toggle" aria-label="Test a stricter wrist score" aria-expanded={open} disabled={busy} onClick={()=>setControls({...controls,open:!open})}>
   <span>Test a stricter wrist score<small>Sarvam Clef · {count(rows)} train rows affected at {minimum.toFixed(2)}</small></span>
   {open?<ChevronDown/>:<ChevronRight/>}
  </button>
  {open&&<div className="ws-body">
   <div className="ws-settings">Minimum colour score
    <select aria-label="Minimum wrist score" value={minimum} disabled={busy} onChange={e=>setControls({open,minimum:+e.target.value})}>
     {[.85,.90,.95,.98,.99].map(v=><option key={v} value={v}>{v.toFixed(2)}</option>)}
    </select>
   </div>
   <p>{omitted.length>0&&<>{row?'The stricter fit skips':'Skip'} {omitted.length} training {omitted.length===1?'episode':'episodes'}{lost>0&&<>, including <b>{lost} of {recoveries} proposed {recoveries===1?'recovery':'recoveries'}</b></>}. </>}Validation stays fixed{retained.length>0&&<>, including {retained.length} {retained.length===1?'episode':'episodes'} below the minimum</>}.</p>
   {fitting?<button className="sf-primary" onClick={cancel}>Cancel comparison</button>:
    !remaining?<p className="sf-warning">No training episodes would remain. Lower the minimum or include more reviews.</p>:
    !omitted.length?<p className="ws-note">All training episodes meet this minimum. Both fits would be identical.</p>:
    !ready?<p className="ws-note">Complete both partitions and check the window settings to compare forecasts.</p>:
    row&&view&&study?<>
     <Paired row={row} unit={group==='mixed'?'group':group!}/>
     <button className="ws-download" onClick={()=>download('kinetic-wrist-study.json',JSON.stringify(wristReport(view.report,impact,study.scores),null,2))}><Download/>Comparison JSON</button>
     <details className="sf-verify">
      <summary>Verify the comparison with NumPy</summary>
      <p>Save the comparison and the unchanged {view.report.datasets.local.draft?'draft':'split'} ZIP. Extract your ZIP. Put the JSON and this script beside forecast.py and read_training.py.</p>
      <button className="ws-download" onClick={()=>download('wrist_study.py',verifier,'text/x-python')}><Download/>wrist_study.py</button>
      <p>From that folder, run the command to check the split, wrist frames and both fits. Only run code from a trusted source.</p>
      <code>python3 wrist_study.py .{view.report.datasets.local.draft?' --allow-draft':''} --check kinetic-wrist-study.json</code>
     </details>
    </>:<button className="sf-primary" onClick={()=>run(exclude)} disabled={busy}>Compare forecasts</button>}
   {fitting&&<p role="status">Fitting both selections on this device…</p>}
   {error&&<p role="alert">{error}</p>}
   <fieldset disabled={busy}>
    <Sources items={omitted} inspect={inspect} title="Inspect omitted training episodes"/>
    <Sources items={retained} inspect={inspect} title="Inspect unchanged validation episodes"/>
   </fieldset>
   <p className="ws-note">Each episode uses its lowest wrist colour score, including earlier frames supporting a return. A score can’t tell you whether a grasp worked. Reviews and exports stay unchanged.</p>
  </div>}
 </section>
}
