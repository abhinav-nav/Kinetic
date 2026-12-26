import {cycles,type Cycle} from './cycles.ts'
import type {Pack,FieldResult} from './field.ts'
import {concerns,type Evidence,type Label} from './semantic.ts'

// Only the calibrated 30 Hz profiles and this small task vocabulary are supported.
export function profile(d:FieldResult){
 const {pack:p}=d.field
 const same=(a:string[],s:string)=>a.join(',')===s
 const ur=same(p.actions,'target_x,target_y,target_z,target_rx,target_ry,target_rz,gripper')&&
   same(p.states,'robot_x,robot_y,robot_z,robot_rx,robot_ry,robot_rz,q1,q2,q3,q4,q5,q6,gripper')&&same(p.cameras,'global,wrist')
 const so=same(p.actions,'shoulder_pan.pos,shoulder_lift.pos,elbow_flex.pos,wrist_flex.pos,wrist_roll.pos,gripper.pos')&&
   same(p.states,p.actions.join(','))&&['fixed,handeye','fixed,wrist','wrist','handeye'].includes(p.cameras.join(','))
 const tasks=ur?['Put the red cylinder and the blue cube into the storage box. Leave all other objects outside the box.']:
  ['Pick up the cube and place it in the box.','Place the blue cube in the box','Place the red cube in the box']
 if((!ur&&!so)||p.fps!==30||p.episodes.some((c,i)=>c.id!==i||!tasks.includes(c.task))||
    d.report.episodes.some(e=>e.status==='hold'||e.samples.some(s=>s.action.at(-1)==null||ur&&![0,1].includes(s.action.at(-1)!))))
  throw Error('Unsupported recording. Check the 30 Hz gripper, camera layout, tasks and episode numbering in docs/mining.md.')
 return {p,ur,events:d.report.episodes.map(ep=>cycles(ep,ur))}
}

export function comparisons(p:Pack,events:Cycle[][]){
 const groups=new Map<string,number[]>()
 for(const c of p.episodes){
  const key=c.source?'source:'+c.source:'episode:'+c.id
  groups.set(key,[...groups.get(key)??[],c.id])
 }
 return Array.from(groups.values()).flatMap(group=>{
  const first=group[0],last=group.at(-1)!
  if(group.length>2||first!==last&&(p.episodes[first].part!=='pre'||p.episodes[last].part!=='post'))
   throw Error('Expected one continuous run or a pre/post pair for each UR5 source.')
  // Controls sample the pause between the two picks. The cut measurement uses its adjacent frames.
  if(first===last&&events[first].length<2)return []
  const left=first===last?events[first][0].open+18:p.episodes[first].frames-1
  const right=first===last?Math.min(left+25,events[first][1].close-1):0
  if(first===last&&right<=left)return []
  return [{first,last,left,right}]
 })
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
 if(repeats.some(x=>proposed.kind!=='recovery'||!proposed.instruction.toLowerCase().includes('return the '+x.color)))flags.push('Recovery target mismatch')
 if(e.task.includes('outside')&&proposed.instruction&&!proposed.instruction.endsWith('Leave all other objects outside the box.'))flags.push('Missing distractor constraint')
 if(!e.task.includes('cylinder')&&e.current.some(o=>o.color!=='unclear'&&/\b(red|blue)\b/.test(e.task)&&!e.task.includes(o.color)))flags.push('Source color conflict')
 return flags
}
