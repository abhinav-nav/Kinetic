import {instructionConflict} from './instruction.ts'
import type {Task} from './domain.ts'
import type {TaskFit} from './taskFit.ts'

type Label={object:string,bin:string}
type Prompt={text:string,expected:Label|null,model:Label|null,local:Label|null,check:string|null,failure:boolean}
export type Measurement={motion:Task,condition:'Settled'|'Exit and return'|'Brief loss',frames:number,
 scores:{task:Task,kind:TaskFit['kind']}[]}
const same=(a:Label|null,b:Label)=>a?.object===b.object&&a.bin===b.bin
const known=(t:Label|null):t is Task=>!!t&&['green','red'].includes(t.object)&&['blue','gold'].includes(t.bin)
export function readings(row:Prompt){
 // The saved language run contains labels and Prism decisions, not literal
 // quotes, word timings or probabilities. Never synthesize missing fields.
 const model=known(row.model)&&!row.failure&&row.check==='supported'?row.model:null
 const reason=model&&instructionConflict({source:'Sarvam',text:row.text,task:model})
 return {local:known(row.local)?row.local:null,model,guarded:reason?null:model,reason}
}
export function pairing(prompt:Prompt,motion:Measurement){
 const input=readings(prompt)
 const observed=(t:Task|null):TaskFit['kind']|'clarify'=>t?motion.scores.find(x=>same(t,x.task))?.kind??'uncertain':'clarify'
 const expected=!prompt.expected?'clarify':motion.condition==='Brief loss'?'uncertain':
  motion.condition==='Exit and return'?'none':same(prompt.expected,motion.motion)?'submitted':'alternative'
 return {expected,local:observed(input.local),model:observed(input.model),guarded:observed(input.guarded)}
}
export function comparePairs(prompts:Prompt[],motions:Measurement[]){
 const pairs=prompts.flatMap(row=>motions.map(s=>pairing(row,s)))
 const positives=pairs.filter(x=>x.expected==='submitted')
 const results=(['local','model','guarded'] as const).map(method=>({
  method,
  matches:positives.filter(x=>x[method]==='submitted').length,
  falseMatches:pairs.filter(x=>x.expected!=='submitted'&&x[method]==='submitted').length,
  clarificationRequests:prompts.filter(x=>!readings(x)[method]).length
 }))
 return {prompts:prompts.length,motions:motions.length,pairs:pairs.length,positives:positives.length,results}
}
