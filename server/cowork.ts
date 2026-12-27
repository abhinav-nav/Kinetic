import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {DocumentError} from './operator-document.ts'
import {readSmall} from './review-services.ts'
import {decision,type Comparison} from '../src/reviewMetrics.ts'

const token=z.string().regex(/^[a-zA-Z0-9_-]{4,120}$/)
const metric=z.number().finite().min(0).max(1e8)
const count=z.number().int().positive().max(30000)
export const numericSummary=z.strictObject({
 all:metric,curated:metric,previous:metric.nullable(),
 trainFrames:count,curatedFrames:count,validationFrames:count,validationEpisodes:count,
 holds:z.number().int().min(0).max(20),changes:z.array(z.strictObject({
  axis:z.number().int().min(0).max(31),delta:z.number().finite().min(-1e8).max(1e8)
 })).max(3)
}).refine(x=>x.trainFrames>=x.curatedFrames&&x.validationEpisodes<=x.validationFrames&&x.validationFrames+x.trainFrames<=30000)
export const coworkInputs=[
 z.strictObject({kind:z.literal('provisionAnalyst')}),
 z.strictObject({kind:z.literal('cowork'),agent:token,metrics:numericSummary})
] as const
const base='https://chat.sarvamclaw.sarvam.ai'
const spec={
 name:'Kinetic policy review',
 instructions:'You help a robotics data reviewer audit a behavior cloning fit. Use only supplied numbers. Normalized action MAE is lower when better. Compare all to curated independently of previous curated. A positive channel delta means worse after curation. State the winner using the provided baseline field. If there was a refit, briefly explain whether it helped versus previous. The field axis_index is the zero-based channel to inspect. Zero means the first channel. Propose one concrete next offline check for that axis, using repeated commands and holds as hypotheses. Do not infer causality, safety, robot success or actual actuator names. Return 2 or 3 concise sentences under 75 words. No tools or external actions. No markdown.',
 settings:{version:1,reasoning:'low',tool_choice:'none',max_output_tokens:1400,limits:{max_turns:1,max_tokens_per_turn:3600},
  builtin_tools:{web_search:false,clarify:false,sandbox:false,code_mode:false,todo:false,schedules:false,subagents:false}}
}
async function call(key:string,path:string,data:object,signal:AbortSignal,nonce=randomUUID()){
 const r=await fetch(base+path,{method:'POST',redirect:'error',signal,
  headers:{Authorization:'Bearer '+key,'X-Panja-Origin':'managed_agents','Content-Type':'application/json','Idempotency-Key':nonce},
  body:JSON.stringify(data)})
 return (await readSmall(r,256000)).toString()
}
export async function provision(key:string){
 const signal=AbortSignal.timeout(36000)
 const created=JSON.parse(await call(key,'/v2/agents',spec,signal))
 const agent=token.parse(created.id)
 const path='/v2/agents/'+agent
 await call(key,path+'/versions',{note:'Analyze aggregate offline action errors without tools or connectors.'},signal)
 await call(key,path+'/deploy',{version:1},signal)
 return {agent}
}
export function readTurn(s:string){
 const events=s.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trim()).filter(v=>v&&v!=='[DONE]').map(v=>JSON.parse(v))
 if(events.some(e=>e.type==='error'||e.type==='abort'||e.finishReason==='error'||e.finishReason==='length'))throw Error()
 const text=events.filter(e=>e.type==='text-delta'&&typeof e.delta==='string').map(e=>e.delta).join('').trim()
 if(!text||text.length>1800||!events.some(e=>e.type==='finish'))throw new DocumentError(502,'No complete report from Cowork. The measured scores are unchanged.')
 return text
}
// Suppress common conflicts between an agent suggestion and the measured evidence.
export function checkSuggestion(text:string,metrics:Comparison){
 const {baseline,inspect}=decision(metrics)
 const missing=/\bno (?:action )?(?:axis|channel)\b.{0,45}\b(?:supplied|provided|given|available)\b|\b(?:axis|channel)(?: index)? (?:is |was )?(?:missing|unspecified|not (?:supplied|provided|given))\b/i
 const unknown=[...text.matchAll(/\b(?:axis|channel)(?: index)?\s*#?\s*(\d+)\b/gi)]
  .some(m=>!metrics.changes.some(c=>c.axis===Number(m[1])))
 const winner=text.match(/\b(all|unfiltered|curated)(?: data| fit| model)? (?:wins|is better|has lower error)\b/i)?.[1].toLowerCase()
 if((inspect!==undefined&&missing.test(text))||unknown||(winner&&(winner==='unfiltered'?'all':winner)!==baseline))
  throw new DocumentError(502,'The suggestion conflicts with the measured results. Use the scores and channel traces above.')
 return text
}
export async function analyze(key:string,id:string,metrics:Comparison){
 const agentId=token.parse(id),x=numericSummary.parse(metrics)
 const signal=AbortSignal.timeout(44000)
 const session=JSON.parse(await call(key,'/v1/conversations',{agentId},signal))
 const body={id:token.parse(session.id),agentId,message:{id:randomUUID(),role:'user',parts:[{type:'text',text:JSON.stringify({...x,...decision(x),axis_index:decision(x).inspect??null})}]}}
 const raw=await call(key,'/v1/responses',body,signal)
 return {text:checkSuggestion(readTurn(raw),x)}
}
