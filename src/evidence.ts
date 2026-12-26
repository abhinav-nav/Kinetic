import {cycles,type Cycle} from './cycles.ts'
import type {Pack,FieldResult} from './field.ts'
import {concerns,checkReturns,type Evidence,type Label} from './semantic.ts'

import {checkMotionLayout,checkRecording} from './recordingLayout.ts'

export function profile(d:FieldResult){
 return intervals(d,checkRecording(d.field.pack))
}

export function motionProfile(d:FieldResult){
 return intervals(d,checkMotionLayout(d.field.pack))
}

function intervals(d:FieldResult,layout:ReturnType<typeof checkMotionLayout>){
 const {pack:p}=d.field
 const {ur,gripperAction}=layout
 const tasks=new Map<number,string>()
 for(const [i,ep] of d.report.episodes.entries()){
  const task=ep.samples[0].taskIndex,title=p.episodes[i].task
  if(task==null||ep.samples.some(s=>s.taskIndex!==task)||tasks.has(task)&&tasks.get(task)!==title)
   throw Error('Ambiguous source task in episode '+ep.episodeIndex+'. Expected one task per recording segment.')
  tasks.set(task,title)
  if(ep.status==='hold'||ep.samples.some(s=>s.action[gripperAction]==null||ur&&![0,1].includes(s.action[gripperAction]!)))
   throw Error('Invalid telemetry or gripper command in episode '+ep.episodeIndex+'. Check the motion audit.')
 }
 return {p,...layout,events:d.report.episodes.map(ep=>cycles(ep,ur,gripperAction))}
}

export function comparisons(p:Pack,events:Cycle[][]){
 const groups=new Map<string,number[]>()
 for(const [i,c] of p.episodes.entries()){
  const key=c.source?'source:'+c.source:'episode:'+c.id
  groups.set(key,[...groups.get(key)??[],i])
 }
 return Array.from(groups.values()).flatMap(group=>{
  // Segment tags establish before and after even when IDs are sparse or reordered.
  const reversed=group.length===2&&p.episodes[group[0]].part==='post'
  const first=reversed?group[1]:group[0],last=reversed?group[0]:group.at(-1)!
  const before=p.episodes[first],after=p.episodes[last]
  if(group.length>2||first!==last&&(before.part!=='pre'||after.part!=='post')||
    first===last&&before.part!=null&&before.part!=='full')
   throw Error('Expected one continuous run or a pre/post pair for each UR5 source.')
  // Controls sample the pause between the two picks. The cut measurement uses its adjacent frames.
  if(first===last&&events[first].length<2)return []
  const left=first===last?events[first][0].open+18:p.episodes[first].frames-1
  const right=first===last?Math.min(left+25,events[first][1].close-1):0
  if(first===last&&right<=left)return []
  return [{first:before.id,last:after.id,left,right}]
 })
}
export function planMining(data:FieldResult){
 const layout=profile(data)
 const {p,ur,wrist,external,gripperAction,gripperState,events}=layout
 const pairs=ur?comparisons(p,events):[]
 const wristCrops=events.reduce((sum,e)=>sum+e.length,0)
 if(!wristCrops)throw Error('No complete gripper intervals detected. Review the action trace before mining.')
 const summary={robot:p.robot,episodes:p.episodes.length,frames:p.frames,verifiedClips:p.cameras.length*p.episodes.length,
  wrist:p.cameras[wrist],external:wrist===external?null:p.cameras[external],gripperAction,gripperState,
  wristCrops,pairedCuts:pairs.filter(w=>w.first!==w.last).length,
  continuousComparisons:pairs.filter(w=>w.first===w.last).length,episodesWithoutGrip:events.filter(e=>!e.length).length}
 return {layout,pairs,summary}
}

export function context(task:string,events:Label['events'],win?:Label['window'],prior:Label['events']=[]):Evidence{
 const linked=win&&win.first!==win.last
 const sustained=(e:Label['events'][number])=>e.open-e.close>=5
 return {task,current:events.filter(sustained),priorColors:linked?prior.filter(sustained).map(e=>e.color):[],
  displacement:linked?win.scene.choice:'unobserved'}
}
export function guard(e:Evidence,events:Label['events'],proposed:Label['proposed'],check:Label['check'],part:string|null){
 const flags=concerns({...e,current:events},proposed,check)
 if(events.some(o=>(o.model.probabilities[o.color]??0)<.8))flags.push('Low wrist certainty')
 if(part==='post'&&['none','unclear','unobserved'].includes(e.displacement))flags.push('Scene change unresolved')
 const repeats=e.current.filter(o=>e.priorColors.includes(o.color)&&[o.color,'both'].includes(e.displacement))
 if(proposed.kind==='recovery'&&!repeats.length)flags.push('Unsupported recovery')
 const conflict=checkReturns(e,proposed)
 if(conflict)flags.push(conflict)
 if(e.task.includes('outside')&&proposed.instruction&&!proposed.instruction.endsWith('Leave all other objects outside the box.'))flags.push('Missing distractor constraint')
 if(!e.task.includes('cylinder')&&e.current.some(o=>o.color!=='unclear'&&/\b(red|blue)\b/.test(e.task)&&!e.task.includes(o.color)))flags.push('Source color conflict')
 return flags
}
