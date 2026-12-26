import {useState} from 'react'
import {ArrowUpRight,Download} from 'lucide-react'
import report from './grip-study.json'
import './gripStudy.css'

const subsets={
 return_grip:'Return grips only',
 whole_recovery:'Entire recovery episodes',
 grip:'All grips',
 place:'Placement grips only'
}
type Selection=keyof typeof subsets
const explanations={
 return_grip:'Training only on returns reduces error on two validation recordings. When we hold out six other recordings one at a time, the return-only model does worse on every one.',
 whole_recovery:'Each selected episode contains a proposed return. This keeps the surrounding motion and any other placements in the same episode.',
 grip:'This model trains on every supported grip, including ordinary placements. Average return error falls across the six training folds, but error rises across the full motion.',
 place:'This control trains on placements alone. Comparing it with return grips helps check whether any improvement is specific to the return label.'
}
const count=(n:number)=>n.toLocaleString('en-US')
function change(before:number,after:number){
 const pct=100*(after/before-1)
 return Math.abs(pct)<.05?'No change':Math.abs(pct).toFixed(1)+'% '+(pct<0?'lower':'higher')
}
function save(){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)+'\n'],{type:'application/json'}))
 a.download='Kinetic-grip-study.json'
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}

export function GripStudy(){
 const params=new URLSearchParams(location.search)
 const [mode,pick]=useState<Selection>(()=>{
  const key=params.get('subset')
  return key&&Object.hasOwn(subsets,key)?key as Selection:'return_grip'
 })
 const [step,setStep]=useState(()=>report.scores.find(r=>r.step===Number(params.get('offset')))?.step??report.scores.at(-1)!.step)
 function update(selector:Selection,n:number){
  pick(selector);setStep(n)
  const url=new URL(location.href)
  url.searchParams.set('subset',selector);url.searchParams.set('offset',String(n));url.hash='grip-study'
  history.replaceState(null,'',url)
 }
 const row=report.scores.find(x=>x.step===step)!
 const baseline=row.heldout.full,model=row.heldout[mode],folds=row.sensitivity
 const results=[
  ['Validation returns',model.returns.groups+' recordings · '+count(model.returns.windows)+' windows',baseline.returns.mae,model.returns.mae],
  ['Training cross-validation','Returns · '+folds[mode].improved+' of '+row.folds.length+' recordings improved',folds.full.mae,folds[mode].mae],
  ['Full validation motion',model.full.groups+' recordings · '+count(model.full.windows)+' windows',baseline.full.mae,model.full.mae]
 ] as const
 const high=Math.max(...results.flatMap(r=>[r[2],r[3]]))
 return <section className="section-block" id="grip-study">
  <div className="section-id"><span>06</span> Training data selection</div>
  <h2>Does training only on returns help?</h2>
  <p className="lead">{explanations[mode]}</p>
  <div className="gs-controls">
   <label>Train on<select value={mode} onChange={e=>update(e.target.value as Selection,step)}>
    {Object.entries(subsets).map(([k,v])=><option key={k} value={k}>{v}</option>)}
   </select></label>
   <label>Predict ahead<select value={step} onChange={e=>update(mode,Number(e.target.value))}>
    {report.scores.map(s=><option key={s.step} value={s.step}>{Math.round(s.step*1000/report.fps)} ms</option>)}
   </select></label>
   <div className="gs-size"><strong>{count(model.trainWindows)} of {count(baseline.trainWindows)}</strong> training windows</div>
  </div>
  <div className="gs-result" aria-live="polite">
   <div className="gs-legend"><span>All training windows</span><span>{subsets[mode]}</span></div>
   {results.map(([key,n,before,after])=><div className="gs-metric" key={key}>
    <div><h3>{key}</h3><small>{n}</small></div>
    <div>{[before,after].map((v,i)=><div key={i} className="gs-value">
     <i aria-hidden="true"><b style={{width:(100*v/high)+'%'}}/></i><span>{v.toFixed(4)}</span>
    </div>)}</div>
    <strong data-worse={after>before}>{change(before,after)} error</strong>
   </div>)}
  </div>
  <p className="gs-note">Lower is better. The same ridge model predicts XYZ commands from recent motion. Gripper timing and Sarvam’s proposed labels select examples. The predictor never sees the labels. Overlapping windows from one recording count as one test of generalization.</p>
  <details>
   <summary>Inspect the eight return recordings</summary>
   <p>We kept the two validation recordings separate. In each training fold we removed one recording, including its other segments, and refitted both models. Each link opens the wrist frame used to label the return.</p>
   <div className="gs-records">
    {report.returns.map(g=>{
     const member=(x:{episodes:number[]})=>x.episodes.includes(g.episode)
     const fold=row.folds.find(s=>s.returnEpisodes.includes(g.episode))
     const before=fold?fold.models.full.mae:baseline.returns.byRecording.find(member)!.mae
     const after=fold?fold.models[mode].mae:model.returns.byRecording.find(member)!.mae
     return <a key={g.episode} href={'/?station&set=ur5&episode='+g.episode+'&labels&grip='+(g.order+1)}>
      <span>{fold?'Train fold':'Validation'}</span><span>Ep {g.episode} · F{g.frame}</span>
      <span>{g.color} {g.object}</span>
      <span>{before.toFixed(4)} → {after.toFixed(4)}</span>
      <strong data-worse={after>before}>{change(before,after)}</strong><ArrowUpRight/>
     </a>
    })}
   </div>
   <p>Absolute errors use each axis’s standard deviation from the full fitting set. We average axes and frames within each recording, then give each recording equal weight. Six training recordings have a proposed return, five red and one blue. These draft results cannot establish success on a robot or the effect of any one model.</p>
  </details>
  <button className="text-link" onClick={save}>Download selection study <Download/></button>
 </section>
}
