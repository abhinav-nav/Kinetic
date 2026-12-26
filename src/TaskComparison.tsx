import React,{useMemo} from 'react'
import {ArrowRight,ScanSearch,StepForward} from 'lucide-react'
import {cap,time} from './domain.ts'
import type {Take} from './archive.ts'
import type {AuditReport} from './forensics.ts'
import {taskFit} from './taskFit.ts'
import './taskComparison.css'

// Keep the observed images fixed across all four hypotheses. In particular,
// changing the submitted task before drawing a simulation would change the
// pixels and give a different answer to a different question.
export function TaskComparison({take,report,inspect}:{
 take:Take,report:AuditReport,inspect:(ms:number)=>void
}){
 const analysis=useMemo(()=>taskFit(take.samples,report.frames.map(f=>f.sample),take.command.task),[take,report])
 const fit=analysis.rows.find(r=>r.fit)
 const pair=fit?cap(fit.task.object)+' → '+fit.task.bin:''
 const title={
  none:'No single transfer explains this motion.',
  uncertain:'The motion is inconclusive.',
  submitted:pair+' is the only match.',
  alternative:'Only '+pair+' fits. Check the instruction.'
 }[analysis.kind]
 return <section className="kf" aria-label="Task comparison" data-outcome={analysis.kind}>
   <h3><ScanSearch size={17}/> Which task fits the motion?</h3>
   <p className="kf-answer">{title}</p>
   <details>
    <summary>Compare all four tasks</summary>
    <p>We tested each transfer against the saved tracks and the positions measured again from the images. Select a row to jump to the evidence.</p>
    <div className="kf-rows">
     {analysis.rows.map(({task,at,reason,submitted,fit})=>
      <button key={task.object+task.bin} className={fit?'kf-match':''} onClick={()=>inspect(at)}>
       <span>
        <strong>{cap(task.object)} <ArrowRight size={13} aria-label="to"/> {cap(task.bin)}
         {submitted&&<small>Requested</small>}{fit&&<small>Match</small>}
        </strong>
        <span>{reason}</span>
       </span>
       <b><StepForward/>{time(at)}</b>
      </button>)}
    </div>
    <p>A match describes the visible motion only. The submitted task, holds and review decision stay unchanged.</p>
   </details>
 </section>
}
