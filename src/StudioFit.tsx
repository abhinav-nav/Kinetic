import {useMemo,useState} from 'react'
import {ArrowRight,Download,Play,Square} from 'lucide-react'
import {sameRunSettings,saveAs,type Project} from './studioProject.ts'
import type {Run} from './studioRuns.ts'
import {PolicyAnalyst} from './PolicyAnalyst.tsx'
import {comparison} from './reviewMetrics.ts'
import type {Access} from './operatorClient.ts'

export const score=(x:number)=>x.toFixed(5)
export const num=(x:number)=>x.toLocaleString('en-US')
const delta=(x:number)=>(x>0?'+':'')+score(x)
export function Trace({series,at,jump}:{series:{data:number[],color:string}[],at?:number,jump?:(f:number)=>void}){
 const all=series.flatMap(s=>s.data)
 if(!all.length)return null
 let min=Infinity,max=-Infinity
 for(const v of all){if(min>v)min=v;if(max<v)max=v}
 const length=series[0].data.length,denom=Math.max(1,length-1)
 return <svg className="chart" viewBox="0 0 720 148" role="img" aria-label="Channel over recorded frames" preserveAspectRatio="none"
  onClick={e=>{const r=e.currentTarget.getBoundingClientRect();jump?.(Math.round((e.clientX-r.left)/r.width*denom))}}>
  {[12,43,74,105,136].map(y=><line key={y} x1="0" y1={y} x2="720" y2={y} stroke="#dce4e1"/>)}
  {series.map((s,j)=><polyline key={j} fill="none" stroke={s.color} strokeWidth="2" vectorEffect="non-scaling-stroke"
   points={s.data.map((v,i)=>i*720/denom+','+(136-(v-min)/(max-min||1)*124)).join(' ')}/>)}
  {at!=null&&<line x1={at*720/denom} x2={at*720/denom} y1={0} y2={148} stroke="#db6108" strokeWidth="2"/>}
 </svg>
}
type Props={p:Project,update:(p:Project)=>void,fit:()=>void,cancel?:()=>void,connected:boolean,setup:(page:'Data'|'Robot & task'|'Review')=>void,
 progress:string,run?:Run,previous?:Run,access:Access,agent:string,exportBundle:()=>void}
export function StudioFit({p,update,connected,fit,cancel,progress,run,previous,setup,access,agent,exportBundle}:Props){
 const holds=p.decisions.filter(d=>d.action==='hold').length
 const [axis,set]=useState(0)
 const needed=!connected?'Data':!p.split.validation.length||!p.split.train.length?'Data':!p.profile.robot.trim()?'Robot & task':holds>=p.split.train.length?'Review':null
 const r=run?.report,a=r?.actions[axis]?axis:0,prev=previous?.report
 const metrics=r&&comparison(r,prev)
 const stale=useMemo(()=>run&&!sameRunSettings(run.project,p),[run,p])
 return <>
  <h1>Train & compare</h1>
  <p className="intro">Fit two state-to-action policies in your browser. Both are scored on exactly the same held-out recordings.</p>
  <section className="panel stack">
   <div className="row spread"><h2>Behavior cloning</h2><span className="chip">On device · CPU</span></div>
   {p.source.kind==='local'&&<small>Training data · {p.source.label}</small>}
   <div className="grid three">{([['epochs','Epochs',2,60,1],['seed','Training seed',0,4294967295,1],['trim','Trim repeats after (s)',0,60,.1]] as const).map(([k,l,min,max,step])=>
    <label key={k}>{l}<input type="number" disabled={!!cancel} min={min} max={max} step={step} value={p.fit[k]} onChange={e=>update({...p,fit:{...p.fit,[k]:+e.target.value}})}/><small>{min}–{max}{k==='trim'?' · 0 disables trimming':''}</small></label>)}</div>
   {p.source.kind!=='media'&&<p>{p.split.train.length} training episodes · {holds} held · {p.split.validation.length} validation episodes locked. Relabels travel as metadata. Only holds and repeated-command trimming change which frames train the curated policy.</p>}
   {needed&&<div className="row spread warn">
    <p>{p.source.kind==='media'?'These recordings are for review only. Save your work, then choose New dataset version in Data to import robot states and actions. Reattach the recordings to review the new version.':
     !connected?'Connect telemetry to train. Video or audio alone supports review only.':needed==='Data'?'Use at least two independent recording groups and reserve one for validation.':needed==='Review'?'Release at least one held training episode.':'Name your robot and apply its profile to continue.'}</p>
    <button onClick={()=>setup(needed)}>Go to {needed} <ArrowRight size={15}/></button>
   </div>}
   {cancel?<div className="row"><button onClick={cancel}><Square size={14}/> Stop training</button><span role="status">{progress}</span></div>:
    <div className="row"><button className="primary" disabled={!!needed} onClick={fit}><Play size={14}/>{run?'Refit both policies':'Train both policies'}</button><button disabled={!!needed} onClick={exportBundle}>Export with telemetry</button></div>}
   <small>The portable .kproject includes all normalized state and action rows and review text. Keep it private. Cameras and keys are excluded.</small>
  </section>
  {run&&r&&metrics&&<>
   <section className="panel stack">
    <div className="row spread"><h2>Held-out action error</h2><small>{run.project.snapshot.slice(0,10)} · {new Date(run.time).toLocaleString()}</small></div>
    {stale&&<p className="warn">Showing an earlier run. Its download uses the saved settings and decisions. Refit to include your latest changes.</p>}
    <div className="grid three numbers">
     <div>Unfiltered<strong>{score(metrics.all)}</strong>{num(metrics.trainFrames)} frames</div>
     <div>Curated<strong>{score(metrics.curated)}</strong>{num(metrics.curatedFrames)} frames</div>
     <div>Change<strong>{delta(metrics.curated-metrics.all)}</strong>{metrics.curated<metrics.all?'Curated wins':metrics.curated>metrics.all?'Unfiltered wins':'Tied'}</div>
    </div>
    <p>Lower normalized mean absolute error is better. Both policies saw {num(metrics.validationFrames)} validation frames for scoring. Held {num(r.counts.heldFrames)} training frames and trimmed {num(r.counts.idleFrames)} repeats.</p>
    {metrics.previous!==null?<p>Previous curated error {score(metrics.previous)} · change {delta(metrics.curated-metrics.previous)} on this split.</p>:prev&&<p>Comparison disabled. The snapshot or validation set differs.</p>}
    <div className="row"><button className="primary" onClick={()=>saveAs('kinetic-'+run.id.slice(0,8)+'.zip',run.archive)}><Download size={16}/> Download both policies</button>
    <button onClick={()=>saveAs('project.json',JSON.stringify(run.project))}>Run configuration</button></div>
    {metrics.all===metrics.curated&&r.counts.removedFrames===0&&<p>Both policies learned from the same frames. To test a different selection, hold a recording in Review and refit on the same split.</p>}
    <small>Private ZIP · weights, sample rows, instructions, review, split, metrics, replay script, model card and checksums. Offline errors do not establish physical success or safety.</small>
   </section>
   <section className="panel stack">
    <h2>Validation replay · episode {r.preview.episode}</h2>
    <label>Action channel<select value={a} onChange={e=>set(+e.target.value)}>{r.actions.map((name,i)=><option key={name} value={i}>{name}</option>)}</select></label>
    <Trace series={[{data:r.preview.actual.map(v=>v[a]),color:'#111'}, {data:r.preview.unfiltered.map(v=>v[a]),color:'#ce6920'}, {data:r.preview.curated.map(v=>v[a]),color:'#079d78'}]}/>
    <div className="row"><b>Recorded</b><b style={{color:'#a14c12'}}>Unfiltered</b><b style={{color:'#057254'}}>Curated</b><small>First {r.preview.actual.length} frames</small></div>
    <div className="scroll"><table><thead><tr><th>Axis</th><th>Unfiltered</th><th>Curated</th><th>Change</th></tr></thead><tbody>
     {r.models.curated.channels?.map((c,i)=>{const all=r.models.unfiltered.channels![i].nmae;return <tr key={i}><td><button onClick={()=>set(i)}>{c.name} <ArrowRight size={13}/></button></td><td>{score(all)}</td><td>{score(c.nmae)}</td><td>{delta(c.nmae-all)}</td></tr>})}
    </tbody></table></div>
    <PolicyAnalyst key={run.id+String(access=== '')} connection={{access,agent}} report={r} previous={prev??null} axes={r.actions} inspect={set}/>
   </section>
  </>}
 </>
}
