import {issueRow,names,type Dataset} from './desk.ts'
import {flagReasons} from './labelFlags.ts'
import {plan,recordingSplit,type Options} from './training.ts'
import {reviewWork,labelPin,type WorkItem} from './reviewQueue.ts'

// A preview is never the export selection. Kept motion can be reviewed for
// labels but is not a pending proposal, even when draft mode is enabled.
export function splitStart(data:Dataset,options:Options,result=plan(data,options)){
 const labels=!!options.semantic
 const prospective=!options.pending&&!result.rows?plan(data,{...options,pending:true}):result
 const preview=prospective!==result&&prospective.rows>0
 const {partition}=recordingSplit(data.field!.pack)
 const queue=reviewWork(data,labels)
 const ready=queue.filter(item=>item.state==='ready')
 const missing=result.train&&!result.validation?'validation':result.validation&&!result.train?'train':undefined
 const needed=ready.filter(item=>!missing||partition(item.n)===missing)
 const current=needed.find(item=>item.n===data.episode)
 const candidate=current??needed[0]??ready[0]??queue.find(item=>item.state==='flagged')??(!result.rows?queue[0]:undefined)
 const counts=preview?prospective:result
 const omitted=queue.filter(item=>counts.items[item.n].split==='omit')
 function target(item:WorkItem){
  const {n,id:episode,state}=item
  const semantic=labels||state==='flagged'
  const motion=data.report.episodes[n]
  const pin=semantic&&state!=='integrity'?labelPin(data,n):undefined
  const frame=pin?.frame??(state==='integrity'?issueRow(motion,motion.issues[0]):0)
  return {state,semantic,n,episode,split:partition(n),frame,camera:pin?.camera??0}
 }
 // Each omitted ID belongs to exactly one group. A dependent return can
 // only be released by revisiting the prior disputed evidence.
 function explain(item:WorkItem){
  const {id,n,state,waitingFor}=item
  const check=data.checks[id],flag=check?.flag
  const issue=data.report.episodes[n].issues[0]
  const source=state==='linked'?omitted.find(v=>v.id===waitingFor):undefined
  const reason=state==='flagged'&&flag?flagReasons[flag.reason]:
   state==='linked'?'Waiting for a flagged grip in episode '+waitingFor:
   state==='withheld'?data.field?.annotations?.labels[n].flags.join(' · ')||'No supported label':
   state==='integrity'&&issue?names[issue.kind]:
   state==='excluded'?'Excluded by a reviewer':
   labels&&check?.decision==='keep'?'Motion kept. The instruction still needs confirmation.':
   labels?'Awaiting label review':'Awaiting motion review'
  return {reason,selected:target(source??item)}
 }
 return {preview,counts,ready:ready.length,next:candidate&&target(candidate),missing,omitted,explain}
}
