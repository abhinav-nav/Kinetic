import {z} from 'zod'
import {existsSync,mkdirSync,readFileSync,rmdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {Gateway,hash,type Model} from '../scripts/semantic/gateway.ts'
import {pickJobs,seeImage,compareImages} from '../scripts/semantic/evidence.ts'
import {annotate} from '../scripts/semantic/annotate.ts'
import {verifyLocalSourceSync} from '../src/localSource.ts'
import {fieldData} from '../src/field.ts'
import {selection,labelFile} from '../src/miningInput.ts'
import {importLabels} from '../src/sidecar.ts'
import {maxJobImages,maxJobEpisodes,type MiningStatus,type MiningTerms} from '../src/miningProtocol.ts'
import type {Label} from '../src/semantic.ts'

const digest=z.string().regex(/^[a-f0-9]{64}$/)
const index=z.number().int().nonnegative()
const identity=z.strictObject({id:z.uuid(),source:digest})
const at=z.strictObject({episode:index,frame:index,camera:index,role:z.enum(['wrist','before','after']),
 file:z.string().max(255),sha256:digest,original:index})
const jpeg=z.string().min(256).max(250000).refine(value=>{
 const prefix='data:image/jpeg;base64,'
 if(!value.startsWith(prefix))return false
 const encoded=value.slice(prefix.length)
 const bytes=Buffer.from(encoded,'base64')
 return bytes.toString('base64')===encoded&&bytes.readUInt16BE(0)===0xffd8&&bytes.readUInt16BE(bytes.length-2)===0xffd9
})
const base=identity.extend({manifest:z.string().min(1).max(15*1024*1024),images:z.array(z.strictObject({at,jpeg})).min(1).max(maxJobImages)})
const schema=z.discriminatedUnion('mode',[
 base.extend({mode:z.literal('cached')}),
 base.extend({mode:z.literal('live'),share:z.literal(true),spend:z.literal(true),limit:z.number().positive().max(9)})
])
type Input=z.infer<typeof schema>
export class MiningError extends Error{
 constructor(public code:number,message:string){super(message)}
}
function validate(input:Input){
 if(hash(input.manifest)!==input.source||Buffer.byteLength(input.manifest)>15*1024*1024)throw new MiningError(422,'The manifest changed. Reopen the original folder.')
 const p=JSON.parse(input.manifest)
 if(!Array.isArray(p?.episodes)||p.episodes.length>maxJobEpisodes)throw new MiningError(422,'Prepare a smaller batch of episodes.')
 const data=fieldData(p)
 verifyLocalSourceSync(p,hash)
 const plan=selection(data)
 const expected=plan.groups.flatMap(group=>group.frames)
 if(expected.length!==input.images.length||expected.some((frame,i)=>
  (Object.keys(frame) as (keyof typeof frame)[]).some(k=>frame[k]!==input.images[i].at[k])))
  throw new MiningError(422,'These crops do not match the camera roles and grip frames for this recording.')
 return {data,plan}
}
type Validated=ReturnType<typeof validate>
type Job={status:MiningStatus,abort:AbortController,fingerprint:string,expires:number}
type Client=(live:boolean,limit:number,signal:AbortSignal)=>Gateway
const ttl=20*60*1000

// The token is an unguessable per-tab capability. Nothing is indexed by a user
// supplied path, project name or episode id. Only the station has this handler.
export class MiningJobs{
 private jobs=new Map<string,Job>()
 private running=false
 constructor(private client:Client=(live,limit,signal)=>new Gateway(live,limit,live?process.env.SARVAM_API_KEY?.trim():undefined,signal),
  private root=resolve('.runtime/semantic'),private configured=!!process.env.SARVAM_API_KEY?.trim()){}
 private spent(){
  const path=resolve(this.root,'meter.json')
  if(!existsSync(path))return 0
  const spent=JSON.parse(readFileSync(path,'utf8')).spent
  if(!Number.isFinite(spent)||spent<0)throw new MiningError(409,'The station spending meter is unavailable.')
  return spent as number
 }
 terms():MiningTerms{
  return {configured:this.configured,available:Math.max(0,Math.floor((9-this.spent())*100)/100)}
 }
 expire(now=Date.now()){
  for(const [id,job] of this.jobs)if(job.expires<=now){
   if(job.status.state==='running'||job.status.state==='stopping')job.abort.abort()
   else this.jobs.delete(id)
  }
 }
 request(action:string,raw:unknown):MiningStatus|MiningTerms|{discarded:true}{
  this.expire()
  if(action==='terms'){z.strictObject({}).parse(raw);return this.terms()}
  if(action==='submit')return this.submit(schema.parse(raw))
  if(!['status','cancel','discard'].includes(action))throw new MiningError(404,'Unknown job operation.')
  const {id,source}=identity.parse(raw),job=this.jobs.get(id)
  if(!job||job.status.source!==source)throw new MiningError(404,'Job expired or unavailable. Prepare the evidence again.')
  if(action==='cancel'&&job.status.state==='running'){
   job.status.state='stopping'
   job.abort.abort()
  }
  if(action==='discard'){
   if(['running','stopping'].includes(job.status.state))throw new MiningError(409,'Cancel the active job first.')
   this.jobs.delete(id)
   return {discarded:true}
  }
  return {...job.status}
 }
 private submit(input:Input){
  const fingerprint=hash(JSON.stringify(input))
  const prior=this.jobs.get(input.id)
  if(prior){
   if(prior.fingerprint!==fingerprint)throw new MiningError(409,'Job ID already belongs to a different request.')
   return {...prior.status}
  }
  if(this.running)throw new MiningError(409,'Another mining job is running on this station. Try again when it finishes.')
  if(this.jobs.size>=24)throw new MiningError(429,'Close finished jobs or wait for them to expire.')
  let validated:Validated
  try{validated=validate(input)}catch(e){
   if(e instanceof MiningError)throw e
   throw new MiningError(422,'The station could not verify the recording layout and grip events.')
  }
  if(input.mode==='live'&&!this.configured)throw new MiningError(409,'Configure Sarvam on the station before using live inference.')
  mkdirSync(this.root,{recursive:true,mode:0o700})
  const lock=resolve(this.root,'job.lock')
  try{mkdirSync(lock,{mode:0o700})}
  catch{throw new MiningError(409,'The local labeler is busy or its previous job was interrupted. Check the station.')}
  let client:Gateway
  const abort=new AbortController()
  try{
   let limit=0
   if(input.mode==='live'){
    if(input.limit>this.terms().available)throw new MiningError(409,'This limit exceeds the remaining local allowance. Refresh the estimate.')
    limit=Math.min(9,+(this.spent()+input.limit).toFixed(6))
   }
   client=this.client(input.mode==='live',limit,abort.signal)
  }catch(e){rmdirSync(lock);throw e}
  const status:MiningStatus={id:input.id,source:input.source,mode:input.mode,state:'running',phase:'wrist',
   progress:0,total:validated.plan.groups.length+validated.plan.layout.p.episodes.length+2,requests:0,cached:0,estimated:0}
  const job={status,abort,fingerprint,expires:Date.now()+ttl}
  this.jobs.set(input.id,job)
  this.running=true
  const initial={...status}
  void this.run(job,input,validated,client).catch(e=>{
   status.state=abort.signal.aborted?'cancelled':'failed'
   const message=e instanceof Error?e.message:''
   if(status.state==='failed')status.error=message.startsWith('No cached result')?'No saved response for this evidence. No provider requests were made.':
    message.startsWith('Local semantic run spending')?'The local estimate reached the job limit. Completed responses are cached.':
    /^(clef|sarvam-[a-z0-9-]+|embeddinggemma-2) HTTP [0-9]{3}$/.test(message)?message+'. Check the provider account and retry.':
    'The station could not complete and validate the proposals. Your motion review is unchanged.'
  }).finally(()=>{
   job.expires=Date.now()+ttl
   try{rmdirSync(lock)}catch{/* Do not clear nonempty locks. */}
   this.running=false
  })
  return initial
 }
 private async run(job:Job,input:Input,{data,plan}:Validated,client:Gateway){
  const {layout,pairs}=plan,{events,p,ur,wrist}=layout
  const state=job.status
  const check=()=>job.abort.signal.throwIfAborted()
  // Sequential requests share the CLI ledger and respect cancellation between
  // model stages. No release of a partial or unvalidated label set.
  const call=client.call.bind(client)
  const seen=new Set<string>()
  client.call=async(model:Model,args:Record<string,unknown>)=>{
   check()
   const result=await call(model,args)
   const receipt=client.receipts.get(result.id)
   if(!seen.has(result.id)){
    seen.add(result.id)
    state.requests++
    if(input.mode==='cached'||client.cacheHits.has(result.id))state.cached++
    else state.estimated=+(state.estimated+(receipt?.estimatedINR??0)).toFixed(6)
   }
   check()
   return result
  }
  const picks=[],windows:NonNullable<Label['window']>[]=[]
  let cursor=0
  for(const pick of pickJobs(p,events,wrist,ur?'ur5':'so101')){
   const target=await seeImage(client,input.images[cursor++].jpeg)
   picks.push({...pick,target});state.progress++
  }
  state.phase='table'
  for(const pair of pairs){
   const scene=await compareImages(client,[input.images[cursor++].jpeg,input.images[cursor++].jpeg])
   windows.push({...pair,scene});state.progress++
  }
  state.phase='instructions'
  const {labels}=await annotate(client,p,picks,windows,false,n=>{
   state.progress=plan.groups.length+n
   if(n===p.episodes.length)state.phase='neighbors'
  })
  check();state.progress++;state.phase='validation'
  const models=[...new Set([...client.receipts.values()].map(r=>r.model))]
  const file=await labelFile(input.source,models,labels)
  if(file.size>5_000_000)throw Error('Result too large')
  await importLabels(data,new TextEncoder().encode(input.manifest).buffer,file)
  const text=await file.text()
  check()
  state.sidecar=text;state.progress++;state.state='done'
 }
}
