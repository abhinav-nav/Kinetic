import {z} from 'zod'
import {digest} from './fileDigest.ts'

// Local portable projects use a dedicated browser worker. The public conversion
// and cloud-fit endpoints keep their smaller limits.
export const maxProjectRows=60_000
export const maxProjectValues=2_000_000
export function checkProjectSize(rows:number,axes:number){
 if(rows>maxProjectRows)throw Error('This batch contains '+rows.toLocaleString('en-US')+' frames. Select up to 60,000 complete frames or use a private worker.')
 if(rows*axes>maxProjectValues)throw Error('Select fewer channels or episodes. The on-device limit is 2 million state and action values.')
}
const short=z.string().max(256),sentence=z.string().max(1200)
const id=z.number().int().min(0).max(2147483647)
const hash=z.string().regex(/^[0-9a-f]{64}$/)
export const roles=['skip','episode','frame','time','group','state','action','task','split','fps'] as const
export const steps=['Recovery review','Speech','Translation','Procedure','Evidence check'] as const
export const column=z.strictObject({field:short,role:z.enum(roles),name:short,unit:z.string().max(40)})
const profile=z.strictObject({
 robot:short,space:z.enum(['Joint','Cartesian','Mixed','Custom']),gripper:short,task:sentence,
 objects:sentence,destinations:sentence,verbs:short,reasons:sentence,language:z.enum(['en-IN','hi-IN','ta-IN','te-IN','mr-IN','gu-IN','kn-IN','bn-IN','od-IN','pa-IN','ml-IN']),
 evidence:sentence,steps:z.array(z.enum(steps)).max(steps.length).refine(x=>x.length===new Set(x).size),fps:z.number().min(.1).max(2000)
})
const decision=z.strictObject({id,action:z.enum(['hold','keep','relabel']),instruction:sentence,operator:sentence,
 language:profile.shape.language,excerpt:sentence,reason:sentence,evidence:sentence})
const source=z.strictObject({kind:z.enum(['local','ur5','so101','hf','media','empty','lerobot']),digest:z.union([hash,z.literal('')]),label:short})
// The fingerprint identifies the bytes. A filename identifies a particular
// attachment when multiple recordings share an identical procedure.
export const assetKey=(a:{digest:string,file:string})=>a.digest+':'+a.file
const asset=z.strictObject({id:id.nullable(),file:short,digest:hash,offset:z.number().min(-86400).max(86400),name:short,kind:z.enum(['camera','audio','document','notes'])})
export const schema=z.strictObject({
 version:z.literal('kinetic.project.v1'),name:z.string().trim().min(1).max(90),source,profile,
 snapshot:z.union([hash,z.literal('')]),mapping:z.array(column).max(256),assets:z.array(asset).max(512),
 fit:z.strictObject({epochs:z.number().int().min(2).max(60),seed:z.number().int().min(0).max(4294967295),trim:z.number().min(0).max(60)}),
 split:z.strictObject({train:z.array(id).max(500),validation:z.array(id).max(500)}),decisions:z.array(decision).max(500)
}).superRefine((p,ctx)=>{
 const {train,validation}=p.split,all=[...train,...validation]
 if(new Set(p.assets.map(assetKey)).size!==p.assets.length||all.length>500||new Set(all).size!==all.length||new Set(p.decisions.map(d=>d.id)).size!==p.decisions.length||
 p.decisions.some(d=>!train.includes(d.id)||!d.instruction.trim()||!d.operator.trim()||!d.evidence.trim()||d.action==='hold'&&!d.reason.trim())||
 (all.length>0&&!p.snapshot)||p.assets.some(a=>a.id!==null&&!all.includes(a.id)))
 ctx.addIssue({code:'custom',message:'Invalid split, evidence or training decision. Validation cannot be edited.'})
})
export type Project=z.infer<typeof schema>
export type Profile=Project['profile']
export type Decision=Project['decisions'][number]
export type Asset=Project['assets'][number]
export type Mapping=Project['mapping']
export type Source=Project['source']
export type Reference='ur5'|'so101'
export const fresh=():Project=>({
 version:'kinetic.project.v1',name:'Untitled project',source:{kind:'empty',label:'',digest:''},snapshot:'',mapping:[],assets:[],decisions:[],
 fit:{epochs:6,seed:42,trim:.5},split:{train:[],validation:[]},profile:preset()
})
export function preset(type?:Reference):Profile{
 const common:Profile={robot:'',space:'Custom',gripper:'',fps:30,language:'en-IN',objects:'',destinations:'',task:'',verbs:'',
  evidence:'Check the motion or recording before confirming.',reasons:'Ambiguous action, Missing evidence, Corrupt recording',steps:[...steps]}
 if(type==='ur5')return {...common,robot:'UR5',space:'Mixed',gripper:'1 open, 0 closed',objects:'Red cylinder, blue cube',destinations:'Storage box',verbs:'Place, return',task:'Put the red cylinder and the blue cube into the storage box. Leave all other objects outside the box.',evidence:'Verify both grips and the pick order. A return needs a confirmed earlier grip from the same recording.'}
 if(type==='so101')return {...common,robot:'SO-101',space:'Joint',gripper:'Recorded gripper position',objects:'Red cube',destinations:'Clear box on the right',verbs:'Pick, place',task:'Pick up the cube and place it in the box.',evidence:'Check the first grasp and the release into the box.'}
 return common
}
export const sha=(s:string)=>digest(new TextEncoder().encode(s).buffer)
export type Episode={id:number,label:string,group:string,split:'train'|'validation',task:string,state:number[][],action:number[][],times:number[]}
export type Dataset={source:string,units:string[],fps:number,states:string[],actions:string[],episodes:Episode[]}
export function splitOf(data:Dataset){
 const list=(s:string)=>data.episodes.filter(e=>e.split===s).map(e=>e.id)
 return {train:list('train'),validation:list('validation')}
}
export function serialize(p:Project,keys:string[]=[]){
 const text=JSON.stringify(schema.parse(p))
 if(keys.some(k=>k.trim().length>=8&&text.includes(k.trim())))throw Error('Remove credential text from the project before saving.')
 return text
}
export function parseProject(text:string){
 let p:unknown
 try{p=JSON.parse(text)}catch{throw Error('Choose an exported Kinetic project JSON.')}
 const parsed=schema.safeParse(p)
 if(!parsed.success)throw Error('Invalid project file. Check the version, split and review fields. Extra fields are blocked.')
 return parsed.data
}
// Schema parsing puts nested fields in a consistent order across live and saved records.
// An incomplete form must remain editable without being treated as a match.
function sameFields<T>(shape:z.ZodType<T>,a:T,b:T){
 const left=shape.safeParse(a),right=shape.safeParse(b)
 return left.success&&right.success&&JSON.stringify(left.data)===JSON.stringify(right.data)
}
export function sameProfile(a:Profile,b:Profile){
 return a===b||sameFields(profile,a,b)
}
export function sameRunSettings(saved:Project,active:Project){
 // Renaming the workspace does not change the policy or the review it was built from.
 return saved===active||saved.snapshot===active.snapshot&&sameFields(schema,saved,{...active,name:saved.name})
}
export function importDecisions(current:Project,text:string):Project{
 // Validate both sides in schema order. Live profiles and attachments can be
 // constructed in a different property order from their serialized versions.
 const saved=parseProject(text)
 const active=schema.parse(current)
 const context=(p:Project)=>JSON.stringify([p.snapshot,p.source.digest,p.split,p.assets,p.profile])
 if(!active.snapshot||context(active)!==context(saved))throw Error('Source, split, evidence or robot profile differs.')
 return {...current,decisions:saved.decisions}
}
export function checked(p:Project,d:Dataset){
 const exact=(o:unknown,keys:string)=>o&&typeof o==='object'&&Object.keys(o).sort().join(' ')===keys
 if(!exact(d,'actions episodes fps source states units')||!Array.isArray(d.episodes)||!d.episodes.length||d.episodes.length>500||
   !d.episodes.every(e=>exact(e,'action group id label split state task times')&&typeof e.task==='string'&&e.task.length<=1200&&
    typeof e.group==='string'&&e.group.trim()&&typeof e.label==='string'&&e.label.length<=128&&
    ['train','validation'].includes(e.split)&&Array.isArray(e.times)&&e.times.length>0&&Array.isArray(e.action)&&
    e.times.every((t,j)=>Number.isFinite(t)&&(!j||Math.abs((t-e.times[j-1])*d.fps-1)<=.5))))throw Error('Invalid episodes, metadata or sample intervals.')
 const groups=new Map<string,string>()
 const state=p.mapping.filter(m=>m.role==='state').map(m=>m.name)
 const action=p.mapping.filter(m=>m.role==='action').map(m=>m.name)
 const units=['state','action'].flatMap(role=>p.mapping.filter(m=>m.role===role).map(m=>m.unit))
 if(JSON.stringify(units)!==JSON.stringify(d.units)||d.source!==p.source.digest||d.fps!==p.profile.fps||JSON.stringify(state)!==JSON.stringify(d.states)||JSON.stringify(action)!==JSON.stringify(d.actions)
 ||JSON.stringify(splitOf(d))!==JSON.stringify(p.split))throw Error('The profile, source or held-out split changed. Rebuild the mapping.')
 let count=0
 for(const ep of d.episodes){
  if(!ep.group||groups.has(ep.group)&&groups.get(ep.group)!==ep.split)throw Error('Keep all episodes from each recording together.')
  groups.set(ep.group,ep.split)
  if(!Array.isArray(ep.state)||ep.state.length!==ep.action.length||ep.times.length!==ep.state.length)throw Error('Frame lengths must match.')
  for(const [list,n] of [[ep.state,state.length],[ep.action,action.length]] as const){
   if(n<1||n>32||!list.every(row=>Array.isArray(row)&&row.length===n&&row.every(Number.isFinite)))throw Error('Invalid vector or channel count.')
  }
  count+=ep.times.length
 }
 checkProjectSize(count,state.length+action.length)
 return d
}
export async function openBundle(text:string){
 const {project,telemetry}=z.strictObject({project:schema,telemetry:z.string().max(64000000)}).parse(JSON.parse(text))
 if(await sha(telemetry)!==project.snapshot)throw Error('The data fingerprint changed. Use the original export.')
 return {project,data:checked(project,JSON.parse(telemetry))}
}
export function saveAs(name:string,blob:Blob|string){
 const url=URL.createObjectURL(typeof blob==='string'?new Blob([blob],{type:'application/json'}):blob)
 const a=document.createElement('a');a.download=name;a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
export function validateFit(p:Project){
 if(!p.split.validation.length||!p.split.train.length)throw Error('Use two independent recording groups with at least one for validation.')
 if(!p.profile.robot.trim())throw Error('Name the robot in Robot & task.')
 if(p.split.train.length<=p.decisions.filter(d=>d.action==='hold').length)throw Error('Release a hold so at least one training episode remains.')
 if(p.mapping.some(m=>['action','state'].includes(m.role)&&!m.unit.trim()))throw Error('Declare units for all state and action channels.')
 schema.parse(p)
}
