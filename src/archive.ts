import {calibrationSchema,type Calibration} from './calibration.ts'
import {requireContinuity} from './continuity.ts'
import {instructionConflict} from './instruction.ts'
import {z} from 'zod'
import {voiceTraceSchema,timedWords} from './voiceTrace.ts'
import {evaluate,policy,type Sample,type Result} from './engine.ts'
import {type Command,type Task} from './domain.ts'
import {scenarios,type Scene} from './scene.ts'
import type {RegistrationSummary} from './registration.ts'
export type BatchSource={id:string,item:number,total:number,sha256:string,durationMs:number}
export type Capture={batch?:BatchSource,calibration?:Calibration,clock?:{startUTC:string,sourceTime:number,width:number,height:number},command:Command&{task:Task},samples:Sample[],scene?:Scene,frames?:string[],parent?:string,origin:'fixture'|'camera'|'video'|'test'}
export type Take=Capture&{audit?:{version:'visual-audit-1',level:'consistent'|'inspect'|'discrepancy',drift95:number|null,conflicts:number,stable:number,total:number,registration?:RegistrationSummary},id:string,created:string,result:Result,review:'pending'|'accepted'|'excluded',note:string,reviewedAt?:string}
const box=z.object({x:z.number().min(0).max(1),y:z.number().min(0).max(1),w:z.number().positive().max(1),h:z.number().positive().max(1)})
const id=z.string().uuid()
const word=z.number().min(0).max(30).nullable()
const count=z.number().int().nonnegative()
const registration=z.object({
 version:z.literal('translation-1'),state:z.enum(['stable','shift','transient','unknown']),
 landmarks:count,measured:count,comparisons:count,peakPx:z.number().nonnegative().nullable(),
 peakAt:count.nullable(),onset:count.nullable(),durationMs:count
})
const schema=z.strictObject({
 batch:z.strictObject({id,item:count.min(1).max(24),total:count.min(1).max(24),sha256:z.string().regex(/^[0-9a-f]{64}$/),durationMs:count.min(1).max(policy.timeout)}).optional(),
 audit:z.object({version:z.literal('visual-audit-1'),level:z.enum(['consistent','inspect','discrepancy']),drift95:z.number().nonnegative().nullable(),conflicts:count,stable:count,total:count,registration:registration.optional()}).optional(),
 calibration:calibrationSchema.optional(),clock:z.object({startUTC:z.iso.datetime(),sourceTime:z.number().nonnegative(),width:z.number().int().positive(),height:z.number().int().positive()}).optional(),
 id,created:z.iso.datetime(),parent:id.optional(),origin:z.enum(['fixture','camera','video','test']),
 command:z.object({speech:voiceTraceSchema.optional(),check:z.object({choice:z.enum(['supported','contradicted','unclear']),probabilities:z.object({supported:z.number().min(0).max(1),contradicted:z.number().min(0).max(1),unclear:z.number().min(0).max(1)}),ms:z.number().nonnegative()}).optional(),parseMs:z.number().nonnegative().optional(),text:z.string().max(240),task:z.object({object:z.enum(['red','green']),bin:z.enum(['blue','gold'])}),source:z.enum(['Sarvam','Local','Fixture']),gloss:z.string().max(1024).optional(),words:z.array(z.object({text:z.string().max(128),start:word,end:word})).max(150).optional(),evidence:z.array(z.string().max(240)).max(2).optional(),warning:z.string().max(256).optional()}),
 scene:z.enum(Object.keys(scenarios) as [Scene,...Scene[]]).optional(),
 samples:z.array(z.object({t:z.number().int().nonnegative().max(60000),red:box.nullable(),green:box.nullable()})).min(1).max(320),
 frames:z.array(z.string().max(400000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)).min(1).max(320).optional(),
 result:z.object({status:z.enum(['block','bin','review','ready']),at:z.number(),onset:z.number(),reason:z.string().max(256)}),
 review:z.enum(['pending','accepted','excluded']),note:z.string().max(360),reviewedAt:z.iso.datetime().optional()
})
export function validate(t:Take){
 const v=schema.parse(t)
 if(v.command.speech){
  const {source,words=[],speech}=v.command
  if(source!=='Sarvam'||JSON.stringify(words)!==JSON.stringify(timedWords(words,speech.samples)))throw Error('Invalid speech provenance')
 }
 if(v.samples.some((s,i)=>i&&s.t<=v.samples[i-1].t))throw Error('Frame order invalid')
 if(v.origin==='fixture'?(!v.scene||v.frames):(!v.frames||v.scene||v.frames.length!==v.samples.length))throw Error('Missing frame evidence')
 if(v.parent===v.id)throw Error('Invalid parent')
 if(v.batch){
  const {item,total,durationMs}=v.batch,last=v.samples.at(-1)!.t
  if(item>total||v.parent||v.calibration||!v.clock||v.clock.sourceTime!==0||!['video','test'].includes(v.origin))throw Error('Invalid batch provenance')
  if(v.samples[0].t>policy.gap||last>durationMs||durationMs-last>policy.gap)throw Error('Incomplete file coverage')
 }
 const decision=evaluate(v.samples,v.command.task,true)
 if(JSON.stringify(decision)!==JSON.stringify(v.result))throw Error('Verdict does not replay')
 if(v.review==='accepted'&&(v.origin==='camera'||v.origin==='video')&&(!v.audit||v.audit.level==='discrepancy'||v.audit.level==='inspect'&&!v.note.trim()))throw Error('Visual verification required')
 const movement=v.audit?.registration
 if(v.review==='accepted'&&movement&&(v.origin==='camera'||v.origin==='video')){
  if(movement.state==='shift'||movement.state!=='stable'&&!v.note.trim())throw Error('Background verification required')
  if(movement.comparisons!==v.samples.length-1||movement.measured>movement.comparisons)throw Error('Invalid registration counts')
 }
 if(v.review==='accepted'&&decision.status!=='ready')throw Error('Unverified take')
 if(v.review!=='pending'&&!v.reviewedAt)throw Error('Missing review date')
 return v
}
export const partialCaptureSchema=schema.pick({id:true,parent:true,origin:true,command:true,clock:true,calibration:true,frames:true,samples:true})
 .required({clock:true,frames:true})
 .extend({origin:z.enum(['camera','video','test'])})
export function makeTake(c:Capture,id:string=crypto.randomUUID()):Take{
 return validate({...c,id,created:new Date().toISOString(),result:evaluate(c.samples,c.command.task,true),review:'pending',note:''})
}
export function digest(data:string){
 return crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))
  .then(hash=>Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join(''))
}
// Callers supply a validated take in canonical archive field order.
export function evidenceDigest(take:Take){
 return digest(JSON.stringify({version:policy.version,take}))
}
export async function pack(t:Take,expected?:string){
 const payload={version:policy.version,take:validate(t)}
 const sha256=await evidenceDigest(payload.take)
 if(expected!==undefined&&expected!==sha256)throw Error('Evidence changed. Rebuild the report before exporting.')
 return JSON.stringify({...payload,sha256})
}
export async function unpack(s:string):Promise<Take>{
 if(s.length>32*1024*1024)throw Error('File exceeds 32 MiB')
 const {version,take,sha256}=JSON.parse(s)
 if(version!==policy.version||sha256!==await digest(JSON.stringify({version,take})))throw Error('File checksum or version mismatch')
 return validate(take)
}
export function download(name:string,raw:string,type:'application/json'|'application/x-ndjson'|'text/html'|'text/x-python'='application/json'){
 const url=URL.createObjectURL(new Blob([raw],{type}))
 const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)
}
// Preserve earlier evidence files for inspection. Reapply today's instruction
// and motion checks when approving or exporting an accepted dataset.
export function requireApprovalEvidence(t:Take){
 if(t.review!=='accepted')return
 const conflict=instructionConflict(t.command)
 if(conflict)throw Error('Instruction check failed. '+conflict)
 requireContinuity(t)
}
export function acceptedIndex(takes:Take[]){
 return takes.filter(t=>t.review==='accepted'&&(t.origin==='camera'||t.origin==='video')).map(t=>{
  const v=validate(t)
  requireApprovalEvidence(v)
  return {id:v.id,origin:v.origin,task:v.command.task,reviewedAt:v.reviewedAt,audit:v.audit,clock:v.clock,...(v.batch?{batch:v.batch}:{})}
 })
}
