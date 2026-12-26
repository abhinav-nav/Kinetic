import type {Dataset,Review} from './desk.ts'
import {counts,reviewWork} from './reviewQueue.ts'

type Side='current'|'file'
export type PickReview={decision?:Side,note?:Side|'both'}
export type Selections=Partial<Record<number,PickReview>>
type Difference='add'|'conflict'
export type DifferenceRow={
 id:number,n:number,current:Review,file:Review,conflict:boolean,
 decision?:Difference,note?:Difference,both?:string
}

function decisionDifference(current:Review,file:Review):Difference|undefined{
 if(!file.decision)return
 if(!current.decision)return 'add'
 if(current.decision!==file.decision)return 'conflict'
 // A motion-only keep cannot undo a confirmed instruction.
 if(file.accepted&&!current.accepted)return 'add'
 if(file.flag){
  const a=current.flag,b=file.flag
  // Both pins have already been checked against this run and camera.
  if(!a||a.frame!==b.frame||a.camera!==b.camera||a.reason!==b.reason||
     a.comment!==b.comment||a.suggestion!==b.suggestion)return 'conflict'
 }
}

// Pass only the dataset produced by restoreReview for the current inputs.
// A sparse review is a set of contributions, not a deletion list.
export function compareReviews(data:Dataset,incoming:Dataset){
 if(data.report!==incoming.report||data.field!==incoming.field)throw Error('Open the matching recording first.')
 const rows:DifferenceRow[]=[]
 let unchanged=0
 for(const [n,episode] of data.report.episodes.entries()){
  const id=episode.episodeIndex
  const current=data.checks[id]??{},file=incoming.checks[id]
  if(!file||(!file.decision&&!file.note?.trim()))continue
  const decision=decisionDifference(current,file)
  const a=current.note?.trim(),b=file.note?.trim()
  // Reimporting a review after combining both notes must not append it twice.
  const included=!!a&&!!b&&('\n'+a+'\n').includes('\n'+b+'\n')
  const note=!b||included?undefined:a?'conflict':'add'
  if(!decision&&!note){unchanged++;continue}
  const both=note==='conflict'?a+'\n'+b:undefined
  const conflict=decision==='conflict'||note==='conflict'
  rows.push({n,id,current,file,conflict,decision,note,both:both&&both.length<=600?both:undefined})
 }
 rows.sort((a,b)=>Number(b.conflict)-Number(a.conflict)||a.n-b.n)
 const semantic=!!data.field?.annotations
 const before=reviewWork(data,semantic)
 return {data,rows,semantic,before,unchanged,conflicts:rows.filter(row=>row.conflict).length}
}
export type ReviewComparison=ReturnType<typeof compareReviews>

export function selected(row:DifferenceRow,pick?:PickReview){
 const decision=row.decision?(pick?.decision??(row.decision==='add'?'file':undefined)):undefined
 const note=row.note?(pick?.note??(row.note==='add'?'file':undefined)):undefined
 const pending=!!row.decision&&!decision||!!row.note&&(!note||note==='both'&&!row.both)
 const changed=decision==='file'||note==='file'||note==='both'
 return {decision,note,pending,changed}
}

export function previewMerge(comparison:ReviewComparison,selections:Selections){
 const {data,before,semantic}=comparison
 const checks={...data.checks}
 const unresolved:number[]=[],changes:number[]=[]
 for(const row of comparison.rows){
  const {id,current,file}=row
  const choice=selected(row,selections[id])
  if(choice.pending)unresolved.push(id)
  if(!choice.changed)continue
  changes.push(id)
  const source=choice.decision==='file'?file:current
  const note=choice.note==='file'?file.note:choice.note==='both'?row.both:current.note
  // Accepted text and evidence always travel with their original decision.
  checks[id]={...source,note}
 }
 const tentative={...data,checks}
 const after=reviewWork(tentative,semantic)
 const byId=new Map(before.map(row=>[row.id,row]))
 const holds=after.flatMap(row=>{
  const prior=byId.get(row.id)!
  // A newly imported confirmation can be paused by an existing flag.
  if(row.state==='linked'&&(prior.state!=='linked'||prior.paused!==row.paused))
   return [{id:row.id,source:row.waitingFor!,rows:row.rows,held:true,confirmed:row.paused}]
  if(prior.state==='linked'&&(row.state==='kept'||row.state==='ready'))
   return [{id:row.id,source:prior.waitingFor!,rows:row.rows,held:false,confirmed:row.state==='kept'}]
  return []
 })
 return {unresolved,changes,holds,before:counts(before),after:counts(after),
  next:unresolved.length||!changes.length?undefined:tentative}
}
