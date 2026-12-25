import {calibrationSchema,type Calibration} from './calibration.ts'
import {z} from 'zod'
import {evaluate,policy,type Sample,type Result} from './engine.ts'
import {type Command,type Task} from './domain.ts'
import {scenarios,type Scene} from './scene.ts'
export type Capture={calibration?:Calibration,clock?:{startUTC:string,sourceTime:number,width:number,height:number},command:Command&{task:Task},samples:Sample[],scene?:Scene,frames?:string[],parent?:string,origin:'fixture'|'camera'|'video'|'test'}
export type Take=Capture&{audit?:{version:'visual-audit-1',level:'consistent'|'inspect'|'discrepancy',drift95:number|null,conflicts:number,stable:number,total:number},id:string,created:string,result:Result,review:'pending'|'accepted'|'excluded',note:string,reviewedAt?:string}
const box=z.object({x:z.number().min(0).max(1),y:z.number().min(0).max(1),w:z.number().positive().max(1),h:z.number().positive().max(1)})
const id=z.string().uuid()
const word=z.number().min(0).max(30).nullable()
const schema=z.strictObject({
 audit:z.object({version:z.literal('visual-audit-1'),level:z.enum(['consistent','inspect','discrepancy']),drift95:z.number().nonnegative().nullable(),conflicts:z.number().int().nonnegative(),stable:z.number().int().nonnegative(),total:z.number().int().nonnegative()}).optional(),
 calibration:calibrationSchema.optional(),clock:z.object({startUTC:z.iso.datetime(),sourceTime:z.number().nonnegative(),width:z.number().int().positive(),height:z.number().int().positive()}).optional(),
 id,created:z.iso.datetime(),parent:id.optional(),origin:z.enum(['fixture','camera','video','test']),
 command:z.object({check:z.object({choice:z.enum(['supported','contradicted','unclear']),probabilities:z.object({supported:z.number().min(0).max(1),contradicted:z.number().min(0).max(1),unclear:z.number().min(0).max(1)}),ms:z.number().nonnegative()}).optional(),parseMs:z.number().nonnegative().optional(),text:z.string().max(240),task:z.object({object:z.enum(['red','green']),bin:z.enum(['blue','gold'])}),source:z.enum(['Sarvam','Local','Fixture']),gloss:z.string().max(1024).optional(),words:z.array(z.object({text:z.string().max(128),start:word,end:word})).max(150).optional(),evidence:z.array(z.string().max(240)).max(2).optional(),warning:z.string().max(256).optional()}),
 scene:z.enum(Object.keys(scenarios) as [Scene,...Scene[]]).optional(),
 samples:z.array(z.object({t:z.number().int().nonnegative().max(60000),red:box.nullable(),green:box.nullable()})).min(1).max(320),
 frames:z.array(z.string().max(400000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)).min(1).max(320).optional(),
 result:z.object({status:z.enum(['block','bin','review','ready']),at:z.number(),onset:z.number(),reason:z.string().max(256)}),
 review:z.enum(['pending','accepted','excluded']),note:z.string().max(360),reviewedAt:z.iso.datetime().optional()
})
export function validate(t:Take){
 const v=schema.parse(t)
 if(v.samples.some((s,i)=>i&&s.t<=v.samples[i-1].t))throw Error('Frame order invalid')
 if(v.origin==='fixture'?(!v.scene||v.frames):(!v.frames||v.scene||v.frames.length!==v.samples.length))throw Error('Missing frame evidence')
 if(v.parent===v.id)throw Error('Invalid parent')
 const decision=evaluate(v.samples,v.command.task,true)
 if(JSON.stringify(decision)!==JSON.stringify(v.result))throw Error('Verdict does not replay')
 if(v.review==='accepted'&&(v.origin==='camera'||v.origin==='video')&&(!v.audit||v.audit.level==='discrepancy'||v.audit.level==='inspect'&&!v.note.trim()))throw Error('Visual verification required')
 if(v.review==='accepted'&&decision.status!=='ready')throw Error('Unverified take')
 if(v.review!=='pending'&&!v.reviewedAt)throw Error('Missing review date')
 return v
}
export function makeTake(c:Capture):Take{
 return validate({...c,id:crypto.randomUUID(),created:new Date().toISOString(),result:evaluate(c.samples,c.command.task,true),review:'pending',note:''})
}
async function digest(data:string){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
}
export async function pack(t:Take){
 const payload={version:policy.version,take:validate(t)}
 return JSON.stringify({...payload,sha256:await digest(JSON.stringify(payload))})
}
export async function unpack(s:string):Promise<Take>{
 if(s.length>32*1024*1024)throw Error('File exceeds 32 MiB')
 const {version,take,sha256}=JSON.parse(s)
 if(version!==policy.version||sha256!==await digest(JSON.stringify({version,take})))throw Error('File checksum or version mismatch')
 return validate(take)
}
export function download(name:string,raw:string){
 const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}))
 const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)
}
function db(){
 return new Promise<IDBDatabase>((resolve,reject)=>{
  const open=indexedDB.open('kinetic-station',1)
  open.onupgradeneeded=()=>open.result.createObjectStore('takes',{keyPath:'id'})
  open.onsuccess=()=>resolve(open.result)
  open.onerror=()=>reject(Error('Local storage unavailable'))
 })
}
export async function transact(item?:Take|string):Promise<Take[]>{
 const connection=await db()
 return new Promise((resolve,reject)=>{
  const tx=connection.transaction('takes',item?'readwrite':'readonly'),store=tx.objectStore('takes')
  if(typeof item==='string')store.delete(item)
  else if(item)store.put(validate(item))
  const query=store.getAll()
  tx.oncomplete=()=>{connection.close();resolve(query.result.sort((a:Take,b:Take)=>b.created.localeCompare(a.created)))}
  tx.onabort=()=>{connection.close();reject(Error('Unable to save. Check available storage.'))}
 })
}


export function acceptedIndex(takes:Take[]){
 return takes.filter(t=>t.review==='accepted'&&(t.origin==='camera'||t.origin==='video')).map(t=>{
  const v=validate(t)
  return {id:v.id,origin:v.origin,task:v.command.task,reviewedAt:v.reviewedAt,audit:v.audit,clock:v.clock}
 })
}
