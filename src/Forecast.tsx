import {useState} from 'react'
import {ArrowUpRight,ArrowLeft,Download,Pause,Play} from 'lucide-react'
import type {Dataset} from './desk.ts'
import type {Key} from './field.ts'
import {cameraRoles} from './recordingLayout.ts'
import report from './forecast.json'
import type {OffsetResult} from './commandForecast.ts'
import './forecast.css'

const names={ur5:'UR5 · Two objects',so101:'SO-101 · Red cube',d1v1:'SO-101 · Blue cube'}
const keys=Object.keys(names) as Key[]
const offsets=report.datasets.ur5.scores.map(row=>row.step)
const count=(n:number)=>n.toLocaleString('en-US')

function download(){
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)+'\n'],{type:'application/json'}))
 link.download='Kinetic-motion-forecast.json'
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}

export function Forecast(){
 const [step,setStep]=useState(()=>{
  const n=Number(new URLSearchParams(location.search).get('ahead'))
  return offsets.includes(n)?n:offsets.at(-1)!
 })
 function pick(n:number){
  setStep(n)
  const url=new URL(location.href)
  url.searchParams.set('ahead',String(n))
  url.hash='forecast'
  history.replaceState(null,'',url)
 }
 const rows=keys.map(key=>{
  const set=report.datasets[key]
  return {key,unit:set.groupUnit,...set.scores.find(s=>s.step===step)!}
 })
 const max=Math.max(...rows.flatMap(r=>[r.hold,r.ridge]))
 return <section className="section-block" id="forecast">
  <div className="section-id"><span>05</span> Training check</div>
  <h2>Can recent motion predict the next command?</h2>
  <p className="lead">Does a ridge model beat repeating the last command? These results use three draft splits. On a labelled dataset, choose <strong>Prepare split → Forecast</strong> to run the same check in your browser.</p>
  <div className="fc-controls">
   <div role="group" aria-label="Forecast horizon">{offsets.map(n=><button key={n} aria-pressed={n===step} onClick={()=>pick(n)}>{n} {n===1?'frame':'frames'}</button>)}</div>
   <span className="micro">{Math.round(step/30*1000)} ms ahead · {count(rows.reduce((s,r)=>s+r.validationWindows,0))} validation windows</span>
  </div>
  <div className="fc-results" aria-live="polite">{rows.map(r=>
   <div className="fc-row" key={r.key}>
    <div><h3>{names[r.key]}</h3><p>{r.validationGroups} held-out {r.unit==='recording'?'recordings':'episodes'}</p></div>
    <div className="fc-bars">{([['Hold',r.hold],['Ridge',r.ridge]] as const).map(([label,v])=>
     <div key={label}><span>{label}</span><i><b style={{width:(100*v/max)+'%'}}/></i><span>{v.toFixed(4)}</span></div>)}</div>
    <div><strong data-worse={r.reductionPct<0}>{Math.abs(r.reductionPct).toFixed(1)}% {r.reductionPct<0?'higher':'lower'} error</strong>
     <p>Lower in {r.groupsImproved} of {r.validationGroups} {r.unit==='recording'?'recordings':'episodes'}</p></div>
    <a aria-label={'Inspect '+names[r.key]+' forecast'} href={'/?station&set='+r.key+'&episode='+r.worst.episode+'&labels&forecast='+step}>
     <span>Largest miss<small>Ep {r.worst.episode} · F{r.worst.anchor}–{r.worst.target}</small></span><ArrowUpRight/>
    </a>
   </div>)}</div>
  <p className="fc-explain">Lower is better. Scores measure absolute command error in training standard deviations across three UR5 position axes or five SO-101 arm joints. This checks draft exports. It does not measure the effect of a label change or robot success.</p>
  <details><summary>How we measured this</summary>
   <p>For each dataset and horizon, ridge regression predicts the change from the previous command using two recorded states and their difference. Hold repeats that command. Both use the same valid windows, without padding or future observations.</p>
   <p>Each held-out UR5 recording gets equal weight. The two SO-101 datasets lack recording IDs, so each episode gets equal weight. The links open the largest average error for each set and highlight its worst channel.</p>
   <p>These 139 draft episodes passed automated checks and still need human review. The model receives no label text or images. This tests the exported signals. It cannot establish gains from relabelling or success on a robot.</p>
  </details>
  <button className="text-link" onClick={download}>Download forecast results <Download/></button>
 </section>
}

export function forecastFor(data:Dataset,step:number){
 const field=data.field
 if(!field?.key||field.files)return
 const set=report.datasets[field.key],result=set.scores.find(s=>s.step===step)
 if(!result||field.pack.revision!==set.revision||field.pack.repo!==set.repo||field.annotations?.run!==set.run)return
 const sample=forecastCase(data,data.episode,result)
 if(sample)return {...sample,key:field.key}
}

export function forecastCase(data:Dataset,n:number,result:Pick<OffsetResult,'step'|'worst'>){
 const {field}=data,ep=data.report.episodes[n],{step,worst:w}=result
 if(!field||!ep)return
 const action=field.pack.actions.indexOf(w.channel),axis=ep.actionByState?.indexOf(action)??-1
 if(ep.episodeIndex!==w.episode||w.target!==w.anchor+step||axis<0||action<0)return
 for(const [index,amount] of [[w.anchor-1,w.held],[w.target,w.recorded]]){
  const v=ep.samples[index]?.action[action]
  if(v==null||Math.abs(Math.fround(v)-amount)>1e-6)return
 }
 return {...w,step,axis,view:cameraRoles(field.pack).external}
}

export type ForecastCase=NonNullable<ReturnType<typeof forecastCase>>&{key?:Key}
export function ForecastEvidence({item,go,play,active}:{item:ForecastCase,go:(n:number)=>void,play:()=>void,active:boolean}){
 const c=item
 return <section className="fc-case" aria-label="Held-out motion forecast">
  <div><strong>Largest miss · {c.channel}</strong>{c.key?<a href={'/?ahead='+c.step+'#forecast'} target="_blank" rel="noopener" title="Open forecasts in another tab"><ArrowLeft/>All forecasts</a>:<span>Your split</span>}</div>
  <p>Hold {c.held.toFixed(4)} · Ridge {c.forecast.toFixed(4)} · Recorded {c.recorded.toFixed(4)}</p>
  <div><button onClick={()=>go(c.anchor)}>Input F{c.anchor}</button><button onClick={()=>go(c.target)}>Target F{c.target}</button>
   <button onClick={play}>{active?<Pause/>:<Play/>}{active?'Pause':'Replay'}</button></div>
  <p>Original command units · {c.step} {c.step===1?'frame':'frames'} ahead. Prediction error alone does not imply a bad label.</p>
 </section>
}
