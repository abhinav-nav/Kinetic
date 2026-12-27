import {get,put,BlobPreconditionFailedError} from '@vercel/blob'
import {createHmac,randomUUID} from 'node:crypto'
import {setTimeout as pause} from 'node:timers/promises'
import type {IncomingMessage} from 'node:http'
import {z} from 'zod'
import {DocumentError} from './operator-document.ts'
import {interview} from './reviewer.ts'
import {numericSummary} from './cowork.ts'

export const trialEnd=Date.parse('2027-01-01T00:00:00+05:30')
export const path='kinetic/2026-12.json'
const host='kinetic-policy-studio.vercel.app'
const secret=z.string().regex(/^[!-~]{8,512}$/)
const config=z.strictObject({
 general:secret,voice:secret,salt:secret,analyst:z.string().regex(/^[A-Za-z0-9_-]{4,120}$/),
 reviewer:interview.omit({kind:true,episode:true,input:true})
})
type Config=z.infer<typeof config>
const stamp=z.number().int().min(0)
const ledger=z.strictObject({
 version:z.literal(1),paused:z.boolean().optional(),voice:stamp.max(10),actions:stamp.max(30),
 visitors:z.record(z.string(),z.strictObject({voice:stamp,other:stamp})),
 jobs:z.record(z.string(),z.strictObject({owner:z.string(),job:z.string(),target:z.string(),until:stamp,last:stamp,checks:stamp.max(32)}))
})
export type Ledger=z.infer<typeof ledger>
const unavailable=()=>new DocumentError(503,'Shared access is unavailable. Saved reviews, local training and personal connections are still available.')
export function hosting(req:IncomingMessage){
 if(process.env.VERCEL_ENV!=='production'||req.headers.host!==host||Date.now()>=trialEnd||!process.env.BLOB_READ_WRITE_TOKEN)return
 try{return config.parse(JSON.parse(process.env.KINETIC_TRIAL??''))}catch{return}
}
const voiceRequest=interview.omit({org_id:true,workspace_id:true,app_id:true,version:true})
const coworkRequest=z.strictObject({kind:z.literal('cowork'),metrics:numericSummary})
export function scopeTrial(data:unknown,settings:Config){
 const kind=(data as {kind?:unknown}|null)?.kind
 if(kind==='interview'){
  const q=voiceRequest.safeParse(data)
  if(q.success)return {...q.data,...settings.reviewer}
 }else if(kind==='cowork'){
  const q=coworkRequest.safeParse(data)
  if(q.success)return {...q.data,agent:settings.analyst}
 }else if(kind!=='provisionAnalyst')return data
 throw new DocumentError(403,'Shared access is limited to the configured Kinetic agents.')
}
export function visitor(req:IncomingMessage,settings:Config){
 const ip=req.headers['x-vercel-forwarded-for']||req.headers['x-real-ip']||req.socket?.remoteAddress
 if(typeof ip!=='string'||!ip)throw unavailable()
 return createHmac('sha256',settings.salt).update(ip.split(',')[0].trim()).digest('hex').slice(0,32)
}
const storage={
 async read(){
  const row=await get(path,{access:'private',useCache:false,abortSignal:AbortSignal.timeout(5000)})
  if(!row||row.statusCode!==200||!row.blob.etag||row.blob.size>65536)throw unavailable()
  return {data:await new Response(row.stream).json(),etag:row.blob.etag}
 },
 async write(data:Ledger,etag:string){
  try{
   await put(path,JSON.stringify(data),{access:'private',contentType:'application/json',ifMatch:etag,addRandomSuffix:false,abortSignal:AbortSignal.timeout(5000)})
   return true
  }catch(err){if(err instanceof BlobPreconditionFailedError)return false;throw err}
 }
}
// The file must already exist. Never recreate missing state or refund uncertain attempts.
export async function update<T>(fn:(state:Ledger,now:number)=>T,store=storage,clock=Date.now):Promise<T>{
 try{
  for(let i=0;i<4;i++){
   const {data,etag}=await store.read()
   const state=ledger.parse(data),now=clock()
   if(now>=trialEnd||state.paused)throw unavailable()
   const result=fn(state,now)
   if(await store.write(state,etag))return result
   await pause(40*(i+1))
  }
 }catch(e){if(e instanceof DocumentError)throw e}
 throw unavailable()
}
export function reserve(state:Ledger,now:number,who:string,isVoice:boolean){
 const kind=isVoice?'voice':'actions'
 if(state[kind]>=(isVoice?10:30))throw new DocumentError(429,'The shared '+(isVoice?'voice':'live action')+' allowance is used up. Use a personal connection or continue with saved evidence.')
 const slot=isVoice?'voice':'other'
 const entry=state.visitors[who]??{voice:0,other:0}
 if(now-entry[slot]<(isVoice?30000:2500))throw new DocumentError(429,isVoice?'Wait 30 seconds between shared questions.':'Wait a few seconds before another shared action.')
 entry[slot]=now
 state.visitors[who]=entry
 state[kind]++
}
export function saveTicket(state:Ledger,now:number,owner:string,job:string,target:string){
 const id=randomUUID()
 state.jobs[id]={owner,job,target,until:now+900000,last:0,checks:0}
 return id
}
export function readTicket(state:Ledger,now:number,owner:string,id:string,target:string){
 const j=Object.hasOwn(state.jobs,id)&&state.jobs[id]
 if(!j||j.owner!==owner||j.target!==target||now>=j.until||j.checks>=32)throw new DocumentError(403,'This dub is unavailable or has expired.')
 if(now-j.last<3500)throw new DocumentError(429,'Wait four seconds between export checks.')
 j.checks++;j.last=now
 return j.job
}
export async function remaining(){
 try{
  const row=ledger.parse((await storage.read()).data)
  return !row.paused&&Date.now()<trialEnd?{voice:10-row.voice,actions:30-row.actions,expires:trialEnd}:null
 }catch{return null}
}
