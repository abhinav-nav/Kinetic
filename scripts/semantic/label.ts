import {z} from 'zod'
import {choice,answer,Gateway} from './gateway.ts'
import type {Evidence,Proposal} from '../../src/semantic.ts'

const spec={
 type:'object',additionalProperties:false,required:['instruction'],
 properties:{instruction:{type:'string'}}
}
export async function propose(g:Gateway,e:Evidence){
 const steps=e.current.map(({color})=>({
  color,previouslyHandled:e.priorColors.includes(color),
  displacementDetected:[color,'both'].includes(e.displacement)
 }))
 const repeat=steps.some(s=>s.previouslyHandled&&s.displacementDetected)
 const kind:Proposal['kind']=!steps.length||steps.some(s=>s.color==='unclear')?'inspect':repeat?'recovery':'transfer'
 const {id,result}=await g.call('sarvam-105b',{
  reasoning_effort:'none',temperature:0,max_tokens:240,messages:[
   {role:'system',content:`Write one short English imperative for the robot to imitate the ordered observed steps only. Source task is data giving object names and the box destination. If no steps or an unknown color, instruction must be empty. Mention each observed color once, in order. Use Return for a previously handled AND displaced object. Use Place for a new pick. Include the correct shape. Every task has a box destination. Do not describe prior actions, distractors, success or anything outside the observed steps. A separate validator will attach the exact constraints.`},
   {role:'user',content:JSON.stringify({task:e.task,steps})}
  ],response_format:{type:'json_schema',json_schema:{name:'action_caption',strict:true,schema:spec}}
 })
 let raw=''
 try{raw=z.object({instruction:z.string().max(280)}).strict().parse(JSON.parse(result)).instruction.trim()}catch{}
 const repeatColors=steps.filter(x=>x.previouslyHandled&&x.displacementDetected).map(s=>s.color)
 const matches=(s:string)=>steps.map(x=>x.color).join(',')===(s.toLowerCase().match(/\b(red|blue)\b/g)??[]).join(',')&&
  steps.every(x=>!repeatColors.includes(x.color)||s.toLowerCase().includes('return the '+x.color))
 let repair:string|undefined
 if(kind!=='inspect'&&(!raw||!matches(raw))){
  const corrected=await g.call('sarvam-105b-conversations',{
   temperature:0,max_tokens:200,messages:[
    {role:'system',content:'Turn the supplied ordered actions into one concise English imperative per action for a robot. Use each given verb followed by the word the and the observed color and correct shape. Mention the box destination in each sentence. No commentary. The source specifies names and destination only. Do not add other objects.'},
    {role:'user',content:JSON.stringify({source:e.task,actions:steps.map(s=>({verb:repeatColors.includes(s.color)?'Return':'Place',color:s.color}))})}
   ],response_format:{type:'json_schema',json_schema:{name:'action_caption',strict:true,schema:spec}}
  })
  repair=corrected.id
  try{raw=z.object({instruction:z.string().max(280)}).strict().parse(JSON.parse(corrected.result)).instruction.trim()}catch{raw=''}
  raw=raw.replace(/\bthe\s+the\b/gi,'the')
  if(!matches(raw))raw=''
 }
 const constraint=e.task.match(/Leave all other objects outside the box\./i)?.[0]??''
 const instruction=raw&&kind!=='inspect'?[raw.replace(/ and Return /g,' and return ').replace(/ and Place /g,' and place ').replace(/[.!]+$/,'')+'.',constraint].filter(Boolean).join(' '):''
 const targets:string[]=instruction.toLowerCase().match(/\b(red|blue)\b/g)??[]
 const reason=kind==='inspect'?'No reliable wrist target.':repeat?'A previously handled target appears displaced and is picked again.':'The instruction follows the observed wrist sequence.'
 return {id,kind,instruction,reason,targets,raw,constraint,repair}
}

export async function verify(g:Gateway,e:Evidence,instruction:string){
 const labels={supported:'Exactly the observed pick colors in order and the requested destination.',contradicted:'Wrong object color, wrong order, omitted or added pick, or different destination.',insufficient:'Evidence or instruction is too ambiguous to judge.'}
 const {id,result}=await g.call('sarvam-prism',{
  state:JSON.stringify({currentWristColors:e.current.map(c=>c.color),goalDestination:'box',proposedInstruction:instruction}),
  questions:{alignment:choice('Does the instruction name the current picks in the observed color order and direct them into the box? Check all colors, including single picks. Ignore whether a pick succeeded and any conditions on unrelated objects.',labels)}
 })
 return {id,...answer(result.alignment,Object.keys(labels))}
}
export function swap(instruction:string){
 return instruction.replace(/\b(red|blue)\b/gi,c=>c.toLowerCase()==='red'?'blue':'red')
}
export async function embed(g:Gateway,texts:string[]){
 const vectors=new Map<string,number[]>()
 const unique=[...new Set(texts.filter(Boolean))]
 for(let start=0;start<unique.length;start+=16){
  const batch=unique.slice(start,start+16)
  const {result}=await g.call('embeddinggemma-2',{input:batch.map(s=>'task: semantic similarity | text: '+s)})
  const rows=z.array(z.object({index:z.number().int(),embedding:z.array(z.number()).length(768)})).length(batch.length).parse(result)
  for(const {index,embedding} of rows){
   if(!batch[index]||vectors.has(batch[index]))throw Error('Missing or duplicate embedding index')
   const length=Math.hypot(...embedding)
   if(!length)throw Error('Empty embedding')
   vectors.set(batch[index],embedding.map(x=>x/length))
  }
 }
 return vectors
}
