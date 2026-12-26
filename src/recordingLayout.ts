import type {Pack} from './field.ts'

// Normalized source bounds shared by the browser, CLI and inspection overlay.
export const wristCrop={x:0.11,y:0.30,width:0.78,height:0.70} as const

// Column positions are local to each recording. Never reorder the source rows.
const urActions=['target_x','target_y','target_z','target_rx','target_ry','target_rz','gripper']
const urStates=['robot_x','robot_y','robot_z','robot_rx','robot_ry','robot_rz','q1','q2','q3','q4','q5','q6','gripper']
const soJoints=['shoulder_pan.pos','shoulder_lift.pos','elbow_flex.pos','wrist_flex.pos','wrist_roll.pos','gripper.pos']
function exact(names:string[],required:string[]){
 return names.length===required.length&&required.every(s=>names.includes(s))
}
export function robotChannels(p:Pick<Pack,'robot'|'actions'|'states'>){
 const ur=p.robot==='ur5'
 if(!ur&&!['so101_follower','so_follower','so101'].includes(p.robot))
  throw Error('Unsupported robot type. Use a calibrated UR5 or SO-101 profile in docs/mining.md.')
 if(!exact(p.actions,ur?urActions:soJoints)||!exact(p.states,ur?urStates:soJoints))
  throw Error('Missing, duplicated or unknown action or state channels. Check the names in docs/mining.md.')
 const grip=ur?'gripper':'gripper.pos'
 const actionByState=p.states.map(s=>{
  const i=p.actions.indexOf(ur?s.replace(/^robot_/,'target_'):s)
  return i<0?null:i
 })
 const rotation=ur?{
  action:urActions.slice(3,6).map(s=>p.actions.indexOf(s)),
  state:urStates.slice(3,6).map(s=>p.states.indexOf(s))
 }:undefined
 return {ur,gripperAction:p.actions.indexOf(grip),gripperState:p.states.indexOf(grip),actionByState,rotation}
}

export function cameraRoles(p:Pick<Pack,'robot'|'cameras'>){
 const names=p.cameras
 const ur=p.robot==='ur5'
 const wrist=names.findIndex(s=>s==='wrist'||!ur&&s==='handeye')
 const external=names.indexOf(ur?'global':'fixed')
 if(wrist<0||external<0&&(ur||names.length!==1)||external>=0&&names.length!==2)
  throw Error('Ambiguous camera roles. Expected UR5 global and wrist or SO-101 wrist or handeye with optional fixed.')
 return {wrist,external:external<0?wrist:external}
}

export function checkMotionLayout(p:Pack){
 const channels=robotChannels(p),views=cameraRoles(p)
 if(p.fps!==30)throw Error('The calibrated recording requires 30 Hz.')
 const header=['episode_index','frame_index','timestamp','task_index',
  ...p.actions.map((_,i)=>'action.'+i),...p.states.map((_,i)=>'observation.state.'+i)].join(',')
 if(!p.csv.startsWith(header+'\n')&&!p.csv.startsWith(header+'\r\n'))
  throw Error('CSV layout does not match the declared action and state channels.')
 const ids=new Set<number>()
 for(const clip of p.episodes){
  if(!Number.isSafeInteger(clip.id)||clip.id<0||clip.id>2147483647||ids.has(clip.id))throw Error('Expected unique nonnegative Int32 episode IDs.')
  ids.add(clip.id)
  if(clip.source!=null&&(!clip.source.trim()||clip.source.trim()!==clip.source))
   throw Error('Missing or malformed source recording ID in episode '+clip.id+'.')
  // Resolve the video feature from the two supported LeRobot layouts.
  for(const [j,cam] of clip.cameras.entries()){
   const path=cam.original.split('/')
   const feature=path[1]?.startsWith('chunk-')?path[2]:path[1]
   if(path[0]!=='videos'||path.length!==4||feature?.split('.').at(-1)!==p.cameras[j])
    throw Error('Camera source disagrees with the declared role in episode '+clip.id+'. Check the source video paths.')
  }
 }
 return {...channels,...views}
}

// The camera and command measurements do not depend on the object vocabulary.
// Language and image inference still require every original task to match.
export function checkRecording(p:Pack){
 const channels=checkMotionLayout(p)
 const tasks=channels.ur?['Put the red cylinder and the blue cube into the storage box. Leave all other objects outside the box.']:
  ['Pick up the cube and place it in the box.','Place the blue cube in the box','Place the red cube in the box']
 for(const clip of p.episodes){
  if(!tasks.includes(clip.task))throw Error('Unsupported task in episode '+clip.id+'. See the calibrated tasks in docs/mining.md.')
 }
 return channels
}
