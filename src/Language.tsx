import React,{useState} from 'react'
import {type Command,cap,scopeIssue} from './domain.ts'
import log from '../public/language.json'
import measurements from './pairing-bench.json'
import {comparePairs,pairing,readings,type Measurement} from './pairing.ts'
import './pairing.css'
export function CheckTrace({cmd}:{cmd:Command}){
 if(!cmd.check)return null
 const {choice,probabilities,ms}=cmd.check
 return <details className={'checktrace '+(choice==='supported'?'':'caution')} open={choice!=='supported'}>
 <summary>Prism · {cap(choice)}</summary>
 <p>Independent review of the spoken or typed request. These are model scores, not physical accuracy.</p>
 {Object.entries(probabilities).map(([key,v])=><div key={key}><span>{cap(key)}</span><progress max={1} value={v}/><span>{(v*100).toFixed(1)}%</span></div>)}
 <p>105B · {cmd.parseMs} ms &nbsp; / &nbsp; Prism · {ms} ms</p>
 {cmd.evidence&&<p>Source phrases · {cmd.evidence.join(' → ')}</p>}
 </details>
}
type Labels={object:string,bin:string}|null
const fmt=(task:Labels)=>task?task.object+' → '+task.bin:'Clarify'
const sequences=measurements as Measurement[]
const comparison=comparePairs(log.rows,sequences)
const names={local:'Local parser',model:'105B + Prism',guarded:'105B + Prism + scope check'}
const outcomes={submitted:'Matches',alternative:'Other transfer',uncertain:'Inspect',none:'No fit',clarify:'Clarify'}
export function PairingReport(){
 const firstCorrection=log.rows.findIndex(r=>!r.local&&r.expected&&r.model)
 const [index,pick]=useState(Math.max(0,firstCorrection))
 const prompt=log.rows[index],read=readings(prompt)
 const groups=Array.from(new Set(sequences.map(m=>m.condition)))
 return <details className="language pair-bench">
  <summary>Instruction and motion · {comparison.prompts} prompts × {comparison.motions} simulated clips</summary>
  <p>Can we follow an operator’s correction and still catch a second request? We replayed saved text decisions against synthetic JPEG sequences. Each clip was tracked before compression and measured again from the saved images.</p>
  <div className="scroll"><table aria-label="Instruction and motion results">
   <thead><tr><th>Reading</th><th>True matches</th><th>False matches</th><th>Clarify</th></tr></thead>
   <tbody>{comparison.results.map(r=><tr key={r.method}><td>{names[r.method]}</td>
    <td>{r.matches} / {comparison.positives}</td><td>{r.falseMatches} / {comparison.pairs-comparison.positives}</td>
    <td>{r.clarificationRequests} / {comparison.prompts}</td></tr>)}</tbody>
  </table></div>
  <label>Replay a saved prompt
   <select value={index} onChange={e=>pick(+e.target.value)}>
    {log.rows.map((p,i)=><option value={i} key={i}>{p.text}</option>)}
   </select>
  </label>
  <div className="pair-readings" aria-live="polite">
   {comparison.results.map(r=><div key={r.method}><span>{names[r.method]}</span><b>{fmt(read[r.method])}</b></div>)}
  </div>
  {read.reason&&<p className="pair-warning">{read.reason}</p>}
  <p>Kinetic checks for a single transfer, then tests the proposed task against each clip. Compare a stable placement with a later exit or a brief loss of visibility.</p>
  <div className="scroll"><table aria-label="Motion matches for selected prompt">
   <thead><tr><th>Simulated path</th>{groups.map(g=><th key={g}>{g}</th>)}</tr></thead>
   <tbody>{sequences.filter(m=>m.condition===groups[0]).map(m=>
    <tr key={fmt(m.motion)}><td>{fmt(m.motion)}</td>
     {groups.map(g=>{
      const sample=sequences.find(x=>x.condition===g&&fmt(x.motion)===fmt(m.motion))!
      const result=pairing(prompt,sample).guarded
      return <td key={g} data-kind={result}>{outcomes[result]}</td>
     })}
    </tr>)}</tbody>
  </table></div>
  <p>These {comparison.pairs} combinations reuse {comparison.prompts} prompts and {comparison.motions} clips. We developed the scope check on this set. The numbers describe a regression test. They cannot estimate accuracy on new voices, tasks or cameras. A motion match never grants approval.</p>
 </details>
}
export function LanguageReport(){
 const rows=log.rows, eligible=rows.filter(r=>r.model&&!r.failure)
 const exact=rows.filter(r=>!r.failure&&fmt(r.model)===fmt(r.expected)).length
 const baseline=rows.filter(r=>fmt(r.local)===fmt(r.expected)).length
 return <details className="language">
 <summary>Language evaluation · {exact}/{rows.length} exact task decisions</summary>
 <p>Live Sarvam 105B Conversations on {log.date.slice(0,10)} · {rows.length} scripted text prompts including Hindi, English and corrections. The local color parser matched {baseline}/{rows.length}. Prism independently supported {eligible.filter(r=>r.check==='supported').length} of {eligible.length} proposed tasks. API failures count as misses. No microphone accuracy is inferred.</p>
 <p>Historical results before the single-transfer guard. Replaying the current guard on the same text would intercept {rows.filter(r=>fmt(r.model)!==fmt(r.expected)&&!r.expected&&scopeIssue(r.text)).length} misread instruction(s). This comparison uses the same prompts and is not a fresh accuracy measurement.</p>
 <div className="scroll"><table><thead><tr><th>Prompt</th><th>Expected</th><th>Local</th><th>105B</th><th>Prism</th><th>Parse time</th></tr></thead>
 <tbody>{rows.map(r=><tr key={r.text}><td>{r.text}</td><td>{fmt(r.expected)}</td><td>{fmt(r.local)}</td><td>{r.failure?'Error':fmt(r.model)}</td><td>{r.check||'—'}</td><td>{r.parseMs!=null?r.parseMs+' ms':'—'}</td></tr>)}</tbody></table></div>
 </details>
}
