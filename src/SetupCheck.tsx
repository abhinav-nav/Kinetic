import React from 'react'
import {CheckCircle2,ScanLine,TriangleAlert} from 'lucide-react'
import {blocks} from './engine.ts'
import {cap} from './domain.ts'
import type {Preflight} from './preflight.ts'
import './setup-check.css'

export function SetupCheck({check,problem}:{check:Preflight|null,problem:string}){
 const ready=check?.phase==='ready'||check?.phase==='preview'
 const warn=!!problem||check?.phase==='adjust'||check?.phase==='frozen'
 const title=problem?'Check the feed':check?({
  ready:'Station ready',preview:'Opening frame aligned',frozen:'Feed interrupted',adjust:'Adjust setup',steady:'Checking stability'
 })[check.phase]:'Awaiting frames'
 return <section className={'setup-check '+(warn?'adjust':ready?'aligned':'')} aria-label="Preflight">
  <div className="row"><strong>{warn?<TriangleAlert/>:ready?<CheckCircle2/>:<ScanLine/>}{title}</strong>
   <small>{check?.source==='file'?'FILE PREVIEW':'CAMERA CHECK'}</small>
  </div>
  <p role="status">{problem||check?.message||'Reading the work surface…'}</p>
  {check&&<>
   <div className="pf-metrics">
   {blocks.map(k=>{
    const target=check.targets[k]
    return <span key={k}><i className={k}/>{cap(k)} · {target.condition==='multiple'?target.count+' found':target.condition==='outside'?Math.round(target.home*100)+'% inside':target.condition}</span>
   })}
   <span title="Mean brightness of the work surface, 0 to 255">Luma · {check.exposure.luma}/255</span>
   </div>
   {check.exposure.warning&&<p className="pf-warning">{check.exposure.warning}</p>}
   {check.source==='file'&&!ready&&<p>File review is still available. A held take cannot enter the accepted index.</p>}
  </>}
 </section>
}
