import {context} from './evidence.ts'
import {observedSteps,type Label} from './semantic.ts'
import type {Dataset} from './desk.ts'
import type {plan} from './training.ts'

export const gripSchema='kinetic.grips.v1'

// The same two calibrated object profiles, sustained intervals and scene rule
// as the semantic gate. No verb comes from the episode kind alone.
export function gripSteps(task:string,label:Label,prior?:Label){
 const evidence=context(task,label.events,label.window,prior?.events)
 const steps=observedSteps(evidence)
 if(steps.length!==label.events.length)throw Error('Unresolved grip in episode '+label.episode)
 return steps.map(({color,previouslyHandled,displacementDetected},order)=>{
  const {close,open,frame,model}=label.events[order]
  const returning=previouslyHandled&&displacementDetected
  const witnesses=returning?prior!.events.filter(e=>e.color===color&&e.open-e.close>=5)
   .map(e=>({episode_index:prior!.episode,frame:e.frame,wrist_id:e.model.id})):[]
  return {order,verb:returning?'return':'place',color,object:color==='red'&&task.includes('cylinder')?'cylinder':'cube',
   close,open,frame,wrist_id:model.id,witnesses,scene_id:returning?label.window!.scene.id:null}
 })
}

export function gripTargets(data:Dataset,report:ReturnType<typeof plan>){
 const labels=data.field!.annotations!.labels
 const lookup=new Map(labels.map(label=>[label.episode,label]))
 const counters={train:0,validation:0}
 return report.items.flatMap((item,i)=>{
  if(item.split==='omit')return []
  const label=labels[i],split=item.split
  const prior=label.window?lookup.get(label.window.first):undefined
  const steps=gripSteps(item.task,label,prior)
  if(steps.some(g=>g.verb==='return')!==(label.proposed.kind==='recovery'))
   throw Error('Incomplete return evidence in episode '+item.episode)
  return steps.flatMap(g=>{
   const first=Math.max(item.first,g.close),endExclusive=Math.min(item.endExclusive,g.open)
   if(first>=endExclusive)return []
   return [{split,grip_index:counters[split]++,episode_index:item.episode,review:item.accepted?'confirmed':'draft',
    ...g,first,endExclusive,boundary:data.field!.pack.robot==='ur5'?'binary_command':'estimated_valley'}]
  })
 })
}

export function gripCounts(grips:ReturnType<typeof gripTargets>,horizon:number){
 let frames=0,complete=0,returns=0,returnFrames=0,returnComplete=0
 for(const g of grips){
  const n=g.endExclusive-g.first,full=Math.max(n-horizon+1,0)
  frames+=n
  complete+=full
  if(g.verb==='return'){
   returns++
   returnFrames+=n
   returnComplete+=full
  }
 }
 return {grips:grips.length,frames,complete,returns,returnFrames,returnComplete}
}
