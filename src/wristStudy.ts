import type {Dataset} from './desk.ts'
import type {plan} from './training.ts'
import {gripSteps} from './grips.ts'
import type {LocalReport} from './forecastReport.ts'
import type {CutoffScore} from './commandForecast.ts'

// A label describes the whole episode even after trimming stationary edges.
// Include the earlier sustained wrist observations that support a return,
// even when those earlier rows are outside the current selection.
export function wristEvidence(data:Dataset,result:ReturnType<typeof plan>){
 const labels=new Map(data.field!.annotations!.labels.map(l=>[l.episode,l]))
 function resolve({episode_index:episode,frame,wrist_id:id}:{episode_index:number,frame:number,wrist_id:string}){
  const event=labels.get(episode)?.events.find(e=>e.frame===frame&&e.model.id===id)
  const score=event?.model.probabilities[event.color]
  if(!event||score===undefined||!Number.isFinite(score)||score<0||score>1)
   throw Error('Missing wrist score in episode '+episode+', frame '+frame+'.')
  return {episode,frame,id,color:event.color,score}
 }
 return result.items.flatMap(({episode,split,rows,task})=>{
  if(split==='omit')return []
  const label=labels.get(episode)!
  const prior=label.window?labels.get(label.window.first):undefined
  const all=gripSteps(task,label,prior).flatMap(g=>[
   resolve({...g,episode_index:episode}),...g.witnesses.map(resolve)
  ])
  if(!all.length)throw Error('No wrist frames in episode '+episode+'.')
  const weakest=all.reduce((a,b)=>a.score<=b.score?a:b)
  return [{episode,split,rows,kind:label.proposed.kind,weakest}]
 }).sort((a,b)=>a.weakest.score-b.weakest.score||a.episode-b.episode)
}
export type WristEvidence=ReturnType<typeof wristEvidence>[number]
export function wristImpact(evidence:WristEvidence[],minimum:number){
 if(!Number.isFinite(minimum)||minimum<.8||minimum>1)throw Error('Choose a wrist minimum between 0.80 and 1.')
 const below=evidence.filter(e=>e.weakest.score<minimum)
 const omitted=below.filter(e=>e.split==='train'),retained=below.filter(e=>e.split==='validation')
 const rows=omitted.reduce((n,e)=>n+e.rows,0)
 const exclude=omitted.map(e=>e.episode).sort((a,b)=>a-b)
 return {minimum,omitted,retained,rows,exclude}
}
export function wristReport(report:LocalReport,impact:ReturnType<typeof wristImpact>,scores:CutoffScore[]){
 const {manifestSha256,run,draft,history,horizon,groupUnit,fps,actions}=report.datasets.local
 return {version:'kinetic.wrist-study.v1',manifestSha256,run,draft,history,horizon,groupUnit,fps,actions,
  method:report.method,alpha:report.alpha,
  selection:'Skip training episodes below the chosen colour minimum on any current or matching return witness wrist frame. Validation stays fixed.',
  metric:'Macro mean absolute command error in units of the original training target SD. Negative change means lower error.',
  limits:'Exploratory offline diagnostic. Scores do not measure grasp or robot success. The split is unchanged.',
  minimum:impact.minimum,excludedRows:impact.rows,excludedTrain:impact.exclude,
  omittedTraining:impact.omitted,unchangedValidationBelowMinimum:impact.retained,scores}
}
