import React from 'react'
import {type Command,cap,scopeIssue} from './domain.ts'
import log from '../public/language.json'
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
