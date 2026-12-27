import {useEffect,useState} from 'react'
import {ArrowUpRight,Download} from 'lucide-react'
import {request,shared,type Access} from './operatorClient.ts'
import {useTrial} from './useTrial.ts'
import {comparison,decision,type FitReport} from './reviewMetrics.ts'
import ur5 from '../operator/cowork-ur5.json'
import so101 from '../operator/cowork-so101.json'
import './review-tools.css'

const value=(x:number)=>x.toFixed(5)
export function AnalystExamples(){
 const [which,pick]=useState(0)
 useEffect(()=>{
  if(location.hash==='#cowork')requestAnimationFrame(()=>document.getElementById('cowork')?.scrollIntoView({block:'center'}))
 },[])
 const {metrics,result}=[ur5,so101][which]
 return <details className="cf-panel analyst-samples" id="cowork" open={location.hash==='#cowork'}>
  <summary>Cowork · Compare two recorded refits</summary>
  <div className="review-tools">
   <p>We excluded training episode 0 in each refit to measure how much it changed the result. Both datasets kept their original validation recordings. Lower normalized action error is better.</p>
   <div className="tools-tabs">{['UR5 · 53 episodes','SO-101 · 50 episodes'].map((name,i)=><button aria-pressed={which===i} key={name} onClick={()=>pick(i)}>{name}</button>)}</div>
   <p>All data {value(metrics.all)} · Trimmed {value(metrics.previous)} · Trimmed with one hold {value(metrics.curated)}</p>
   <div className="tool-answer"><small>Saved Sarvam Managed Agents response · {metrics.validationFrames} validation frames</small><p>{result.text}</p></div>
   <p>These are offline predictions. The agent suggests follow-up checks. It cannot select a checkpoint or approve a rollout.</p>
  </div>
 </details>
}

type Props={connection?:{access:Access,agent:string},report:FitReport,previous:FitReport|null,axes:string[],inspect:(axis:number)=>void}
export function PolicyAnalyst({connection,report,previous,axes,inspect}:Props){
 const [key,auth]=useState(''),[agent,select]=useState('')
 const [busy,wait]=useState(''),[error,warn]=useState(''),[answer,show]=useState('')
 const trial=useTrial(!connection)
 const [opt,choose]=useState(false)
 const access=connection?connection.access:opt?trial?shared:'':key
 const id=connection?connection.agent:agent
 const metrics=comparison(report,previous)
 const result=decision(metrics)
 async function invoke(create:boolean){
  if(busy)return
  wait(create?'Creating the analyst':'Analyzing the fit');warn('');show('')
  try{
   if(create)select((await request<{agent:string}>(key,{kind:'provisionAnalyst'})).agent)
   else show((await request<{text:string}>(access,{kind:'cowork',...(access===shared?{}:{agent:id}),metrics})).text)
  }catch(e){warn(e instanceof Error?e.message:'Request failed.')}finally{wait('')}
 }
 const blocked=!!busy||metrics.holds>20||access!==shared&&access.trim().length<8
 const exportData={metrics,result,agentComment:answer||null}
 return <details className="cf-review analyst">
  <summary>Cowork · Investigate the fit</summary>
  <div className="review-tools">
   <p>{result.baseline==='tie'?'Both fits have equal error.':(result.baseline==='all'?'All data':'Curated data')+' had lower validation error by '+value(Math.abs(result.delta))+'.'}
   {result.reviewDelta!==null&&' Change from the previous curated fit '+(result.reviewDelta>0?'+':'')+value(result.reviewDelta)+'.'}</p>
   <div className="tools-row">{metrics.changes.map(c=><button key={c.axis} onClick={()=>inspect(c.axis)}>{axes[c.axis]} {c.delta>0?'+':''}{value(c.delta)} <ArrowUpRight size={16}/></button>)}</div>
   <p>Choose a channel above to inspect the trace. Positive values show where curation raised error the most. Use Cowork for a suggested next experiment.</p>
   <details><summary>Review the numbers sent to Sarvam</summary>
    <pre>{JSON.stringify(exportData.metrics,null,2)}</pre>
   </details>
   {metrics.holds>20&&<p>Live analysis supports up to 20 holds. Compare the local metrics above.</p>}
   {!connection&&trial&&!key&&<label><input type="checkbox" disabled={!!busy} checked={opt} onChange={e=>{choose(e.target.checked);show('')}}/> Send aggregate scores to the shared Sarvam analyst · {trial.actions} actions left</label>}
   {!connection&&!opt&&<><p>Creating an analyst saves a private version in your Sarvam Managed Agents workspace. Copy the ID to reuse it. Analysis starts a separate, potentially billable session with aggregate metrics only. Keys stay in memory and pass through Kinetic to Sarvam.</p>
   <div className="tools-row">
    <label className="tool-field">Sarvam API key<input autoComplete="off" type="password" maxLength={512} disabled={!!busy} value={key} onChange={e=>auth(e.target.value)}/></label>
    <label className="tool-field">Kinetic analyst ID<input type="text" placeholder="Create or paste an ID" autoComplete="off" maxLength={120} disabled={!!busy} value={agent} onChange={e=>{select(e.target.value.trim());show('')}}/></label>
   </div></>}
   <div className="tools-row">
    {connection&&!access?<span>Enable live access in Connections to send scores to Sarvam.</span>:connection&&access!==shared&&!id?<span>Add a Cowork analyst in Connections.</span>:!id&&access!==shared?<button disabled={blocked} onClick={()=>void invoke(true)}>Create private analyst</button>:<button disabled={blocked} onClick={()=>void invoke(false)}>Analyze with Cowork</button>}
    {key&&<button disabled={!!busy} onClick={()=>auth('')}>Clear key</button>}
    <a href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(exportData,null,2))} download="kinetic-comparison.json"><Download size={15}/> Save comparison</a>
   </div>
   {busy&&<p role="status">{busy}…</p>}
   {error&&<p role="alert" className="tool-error">{error}</p>}
   {answer&&<div className="tool-answer"><small>Cowork · suggestion for review</small><p>{answer}</p></div>}
  </div>
 </details>
}
