import React,{useEffect,useState} from 'react'
import {ArrowRight,Download} from 'lucide-react'
import {download} from './archive.ts'

type Report=typeof import('./continuity-bench.json')
export function ContinuityReport({replay}:{replay:()=>void}){
 const [data,set]=useState<Report>(),[failed,fail]=useState(false)
 useEffect(()=>{import('./continuity-bench.json').then(m=>set(m.default)).catch(()=>fail(true))},[])
 if(!data)return failed?<p>Could not load the placement tests. Reload the station.</p>:null
 const {stats:s,rows}=data
 return <details className="language">
  <summary>After placement · {s.held}/{s.adverse} late failures held</summary>
  <p>All {s.earlyReady} early passes in {s.adverse} adverse trials were followed by a second move, lost visibility or a failed placement. Checking the last frame alone missed {s.lastFrameMiss}. The audit held {s.falseHolds} of {s.clean} stable trials. A brief recovered loss calls for inspection.</p>
  <p>Each of the {s.total} synthetic trials uses 27 measurements on the rendered station mat. The stored and JPEG traces agreed on {s.independentAgreement} checks. Single takes aim to record another 0.75 seconds after placement. Batch videos are checked through the last sample.</p>
  <div className="scroll" tabIndex={0} role="region" aria-label="Placement continuity test results"><table>
   <thead><tr><th>Condition</th><th>Expected audit</th><th>Matched</th><th>Early passes</th><th>Final-frame passes</th></tr></thead>
   <tbody>{[...new Set(rows.map(r=>r.condition))].map(condition=>{
    const group=rows.filter(r=>r.condition===condition),expected=group[0].expected
    return <tr key={condition}><td>{condition}</td><td>{expected==='discrepancy'?'Hold':expected==='inspect'?'Inspect':'Consistent'}</td>
     <td>{group.filter(r=>r.expected===r.observed).length} / {group.length}</td>
     <td>{group.filter(r=>r.motion==='ready').length}</td><td>{group.filter(r=>r.finalFramePass).length}</td></tr>
   })}</tbody>
  </table></div>
  <div className="source after-links"><button className="primary" onClick={replay}>Replay exit and return <ArrowRight/></button>
   <button className="secondary" onClick={()=>download('kinetic-continuity.json',JSON.stringify(data,null,2))}><Download/> Download trials</button></div>
 </details>
}
