import {useState} from 'react'
import {ArrowUpRight,ChevronDown,Download,FlaskConical,FileJson,CheckCircle2} from 'lucide-react'
import {api,count,dates,type Report,type Run} from './client'
const fmt=(n:number)=>Math.abs(n)>9999||Math.abs(n)<.0001&&n!==0?n.toExponential(2):n.toFixed(4)
const colors=['#111c25','#c57431','#027b64']
function Chart({lines,labels,x,at,select}:{lines:number[][],labels:string[],x:number[],at:number,select:(n:number)=>void}){
 const width=800,height=224,pad=12
 const low=Math.min(...lines.flat()),high=Math.max(...lines.flat())
 const posX=(n:number)=>pad+(x.length===1?.5:n/(x.length-1))*(width-2*pad)
 const posY=(v:number)=>height-pad-(high===low?.5:(v-low)/(high-low))*(height-pad*2)
 return <div className="chart">
  <div className="legend">{lines.map((l,i)=><span key={i}><i style={{background:colors[i]}}/>{labels[i]}<b>{fmt(l[at])}</b></span>)}<span>{labels[0]==='Recorded'?'Frame':'Epoch'} {x[at]}</span></div>
  <svg viewBox={'0 0 '+width+' '+height} preserveAspectRatio="none" role="img" aria-label={labels.join(' compared with ')}
    onPointerMove={e=>{if(e.pointerType==='touch')return;const r=e.currentTarget.getBoundingClientRect();select(Math.max(0,Math.min(x.length-1,Math.round(((e.clientX-r.left)/r.width*width-pad)/(width-2*pad)*(x.length-1)))))}}>
   {[0,1,2,3,4].map(i=><path key={i} d={'M0 '+(pad+i*(height-2*pad)/4)+' H800'} stroke="#e2e6e4" strokeDasharray="4 5"/>)}
   {lines.map((line,i)=><polyline key={i} points={line.map((v,j)=>posX(j)+','+posY(v)).join(' ')} fill="none" stroke={colors[i]} strokeWidth={i===0?2.5:1.8} vectorEffect="non-scaling-stroke"/>)}
   <line x1={posX(at)} x2={posX(at)} y1={0} y2={height} stroke="#1e2f37" strokeWidth={1}/>
   {lines.map((line,i)=><circle key={i} cx={posX(at)} cy={posY(line[at])} r={4.3} fill={colors[i]} stroke="#fff"/>)}
  </svg>
  <input aria-label={labels[0]==='Recorded'?'Preview frame':'Inspect epoch'} type="range" value={at} min={0} max={x.length-1} onChange={e=>select(+e.target.value)}/>
  <div className="row"><small>{x[0]}</small><small>{x[x.length-1]}</small></div>
 </div>
}
export function Results({report:r,run,open}:{report:Report,run:Run,open:(id:string)=>void}){
 const {preview:p,models:m,counts:c,semantic:s}=r
 const [axis,channel]=useState(0),[trace,toggle]=useState(true)
 const [at,seek]=useState(Math.floor(p.frames.length/2)),[epoch,scrub]=useState(r.epochs-1)
 const [epochs,pickEpochs]=useState(run.epochs),[posting,refitting]=useState(false),[problem,fail]=useState('')
 async function refit(){
  refitting(true)
  try{
   const next=await api<Run>('/runs?reuse='+run.id+'&epochs='+epochs,'POST')
   open(next.id)
  }catch(e){fail((e as Error).message)}finally{refitting(false)}
 }
 const [test,show]=useState(''),[busy,wait]=useState(false)
 const change=m.unfiltered.nmae?(m.curated.nmae/m.unfiltered.nmae-1)*100:undefined
 const comparison=change!==undefined&&Math.abs(change)>=.005?Math.abs(change).toFixed(2)+'% '+(change<0?'lower':'higher')+' error':
  m.curated.nmae===m.unfiltered.nmae?'Same error':change===undefined?'Compare scores':'Less than 0.01% change'
 const resource='/runs/'+run.id
 const reference=run.source.startsWith('example:')?run.source.slice(8):''
 async function verify(){
  wait(true)
  try{
   for(const k of ['curated','unfiltered'] as const){
    const rows=await api<{actions:number[][]}>(resource+'/predict?model='+k,'POST',undefined,{states:p.states})
    if(rows.actions.length!==p.states.length||rows.actions.some((row,i)=>row.length!==r.actions.length||row.some((v,j)=>Math.abs(v-p[k][i][j])>1e-4+2e-4*Math.abs(v))))throw Error('Checkpoint output mismatch.')
   }
   show('Both checkpoints reproduced all '+count(p.frames.length*r.actions.length)+' action values each.')
  }catch(e){show((e as Error).message)}finally{wait(false)}
 }
 return <div className="results">
  <section className="panel score">
   <div className="row"><small className="success"><CheckCircle2/>Training complete</small>
    <a href={'/v1'+resource+'/bundle'} download className="primary"><Download/>Download policies</a></div>
   <div className="scores">
    <div><small>All training data</small><strong>{fmt(m.unfiltered.nmae)}</strong><p>{count(c.trainFrames)} frames</p></div>
    <div><small>Curated data</small><strong>{fmt(m.curated.nmae)}</strong><p>{count(c.curatedFrames)} frames</p></div>
    <div><small>After filtering</small><strong className={change&&change>0?'caution':'green'}>{comparison}</strong><p>{count(c.removedFrames)} frames removed</p></div>
   </div>
   <p>Lower is better. Mean absolute action error is scaled by the original training standard deviation on each channel. Both policies were evaluated on the same {count(c.validationFrames)} unseen frames. The constant action baseline scored {fmt(m.baseline.nmae)}.</p>
  </section>
  {!!run.saved&&<section className="panel saved"><div><h3>Saved dataset</h3><p>Retrain from the original upload until {dates(run.created+604800)}. This creates a motion-only run without new Sarvam calls.</p></div>
   <div className="row"><select aria-label="Retraining epochs" value={epochs} onChange={e=>pickEpochs(+e.target.value)}>{[...new Set([run.epochs,5,10,20,40,60])].sort((a,b)=>a-b).map(v=><option key={v} value={v}>{v} epochs</option>)}</select>
   <button disabled={posting} onClick={refit} className="secondary">Retrain</button></div>{problem&&<p role="alert" className="error">{problem}</p>}</section>}
  <div className="resultgrid">
   <section className="panel traces">
    <div className="tabs"><button aria-pressed={trace} onClick={()=>toggle(true)}>Held-out actions</button><button aria-pressed={!trace} onClick={()=>toggle(false)}>Learning curves</button></div>
    {trace?<><div className="row trace-title"><h3>Episode {p.episode}</h3>
     <select aria-label="Action channel" value={axis} onChange={e=>channel(+e.target.value)}>{r.actions.map((a,i)=><option key={i} value={i}>{a}</option>)}</select></div>
     <Chart x={p.frames} lines={[p.actual,p.unfiltered,p.curated].map(line=>line.map(row=>row[axis]))} labels={['Recorded','All data','Curated']} at={at} select={seek}/>
     <p>First {p.frames.length} recorded steps in native channel units. The replay starts from logged states. It does not simulate how a robot would respond.</p></>:
     <><h3 className="trace-title">Normalized action error</h3>
     <Chart x={m.curated.curve.map(o=>o.epoch)} lines={[m.curated.curve.map(o=>o.train),m.unfiltered.curve.map(o=>o.validation),m.curated.curve.map(o=>o.validation)]} labels={['Curated train','All data val','Curated val']} at={epoch} select={scrub}/>
     <p>Both checkpoints use the final epoch. Validation error measures how closely each policy matches actions on separate recordings.</p></>}
   </section>
   <section className="panel info"><small>Policy details</small><h3>Behavior cloning</h3>
    {Object.entries({'State inputs':r.states.length,'Action outputs':r.actions.length,'State history':r.history+' frames','Sample rate':Number(r.fps.toFixed(3))+' Hz','Training groups':r.split.trainGroups,'Validation groups':r.split.validationGroups,'Episodes':c.episodes}).map(([k,v])=><div className="row" key={k}><span>{k}</span><b>{v}</b></div>)}
    <button disabled={busy} className="secondary full" onClick={verify}><FlaskConical/>{busy?'Replaying…':'Test both policies'}</button>
    {test&&<p role="status">{test}</p>}
   </section>
  </div>
  <section className="panel details">
   <h2>What changed in the data?</h2>
   <p>The curated model skipped {c.heldEpisodes} training episodes on hold. Validation includes every frame of its original recording groups.</p>
   {s.mode!=='offline'&&<div className="audit">
    <small>Sarvam · {s.mode==='saved'?'saved evidence':'live inference'}</small>
    <h3>{s.labeled} supported labels · {s.semanticHolds} holds · {s.recoveries} recoveries</h3>
    <p>{s.note} Semantic holds affect training selection. The policy reads numeric states only.</p>
    {s.samples.map(sample=><div key={sample.episode} className="sample">
      <b>EP {sample.episode}</b><div>{sample.instruction||'No supported instruction'}<p>{sample.hold||sample.kind}</p></div>
      {reference&&<a className="link" href={'/?station&set='+reference+'&episode='+sample.episode+'&labels'}>Inspect <ArrowUpRight/></a>}</div>)}
    {s.mode==='live'&&s.modelCalls?<><div className="model-counts">{Object.entries(s.modelCalls).map(([model,n])=>
     <span key={model}><b>{n}</b> {model}</span>)}</div>
     <p>{s.successfulCalls} successful responses from {s.calls} live requests. Review holds apply to the curated policy only.</p></>:<p>{s.models.join(' · ')} · {s.calls} new calls</p>}
   </div>}
   <details><summary>Training exclusions <ChevronDown/></summary>
    {r.curation.rules.map(t=><p key={t}>{t}</p>)}
    <div className="scroll">{r.curation.removed.map(o=><div className="row" key={o.id}><b>EP {o.id}</b><span>{o.reason}</span><b>{count(o.frames)} rows</b></div>)}</div>
   </details>
   <details><summary>Action error by channel <ChevronDown/></summary>
    <table><thead><tr><th>Channel</th><th>All data</th><th>Curated</th></tr></thead><tbody>
     {m.curated.channels.map((o,i)=><tr key={i}><td>{o.name}</td><td>{fmt(m.unfiltered.channels[i].nmae)}</td><td>{fmt(o.nmae)}</td></tr>)}</tbody></table>
   </details>
   <details><summary>Dataset, split and checkpoint files <ChevronDown/></summary>
    <p>{String(r.input.provenance)} · {count(c.frames)} samples</p>
    <p>Training episodes · {r.split.train.join(', ')}</p><p>Validation episodes · {r.split.validation.join(', ')}</p>
    <p>Input order · {r.states.join(', ')}</p><p>Output order · {r.actions.join(', ')}</p>
    <p>The ZIP includes policy.npz for the curated model, unfiltered.npz for the full training set, a NumPy inference script, a model card, metrics and checksums. Download it before {dates(run.created+7*86400)}.</p>
    <code>SHA-256 · {run.sha256}</code>
    {r.caveats.map(x=><p key={x}>{x}</p>)}
   </details>
   <div className="row actions"><a href={'/v1'+resource+'/metrics'} download="metrics.json" className="link"><FileJson/>Download metrics</a>
    <a href={'/v1'+resource+'/bundle'} download className="primary"><Download/>Download policies</a></div>
   <p>For offline evaluation. These results do not establish safe operation or physical task success.</p>
  </section>
 </div>
}
