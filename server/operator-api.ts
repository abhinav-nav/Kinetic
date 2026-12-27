import type {IncomingMessage,ServerResponse} from 'node:http'
import {createHash} from 'node:crypto'
import {readDocument,DocumentError} from './operator-document.ts'
import {translateCorrection} from './operator-language.ts'
import {languages} from '../src/operatorLanguages.ts'
import {assess,trainEpisodes} from '../src/operatorRules.ts'
import {propose,verify} from '../scripts/semantic/label.ts'
import {seeImage} from '../scripts/semantic/evidence.ts'
import type {Model} from '../scripts/semantic/gateway.ts'
import {z} from 'zod'
import {audioInputs,dictate,startDub,pollDub,recording} from './review-services.ts'
import {coworkInputs,provision,analyze} from './cowork.ts'
import {askReviewer,interview} from './reviewer.ts'

declare const KINETIC_CROPS: Record<string,string>
const inputs=z.discriminatedUnion('kind',[
 ...audioInputs,...coworkInputs,interview,
 z.strictObject({kind:z.literal('document'),filename:z.string().max(180),data:z.string().max(3733336)}),
 z.strictObject({kind:z.literal('translate'),text:z.string().min(1).max(240),language:z.string().refine(c=>languages.some(l=>l.code===c))}),
 z.strictObject({kind:z.literal('recheck'),episode:z.number().int(),instruction:z.string().min(1).max(500)})
])
// No disk, shared response cache, environmental credential or provider redirects.
async function recheck(id:number,instruction:string,key:string) {
 const ep=trainEpisodes.find(x=>x.id===id)
 if(!ep||!ep.picks.length||ep.picks.length>3||!assess(ep,instruction,instruction).pass)
  throw new DocumentError(422,'Check the transfer against the wrist evidence first.')
 const deadline=AbortSignal.timeout(48_000)
 let count=0
 const client={async call(model:Model,args:Record<string,unknown>){
  if(++count>6)throw Error()
  const chat=model.startsWith('sarvam-105b')
  const body=JSON.stringify({...args,model})
  const response=await fetch('https://api.sarvam.ai/v2/'+(chat?'chat/completions':'systemone'),{
   method:'POST',redirect:'error',headers:{'api-subscription-key':key,'content-type':'application/json'},
   signal:deadline,body})
  if(!response.ok)throw Error()
  const json=await response.json() as any
  const result=chat?json.choices?.[0]?.message?.content:json.answers
  if(!result)throw Error()
  return {id:createHash('sha256').update(body).digest('hex'),result}
 }}
 const current=[]
 for(const pick of ep.picks){
  const image=KINETIC_CROPS[ep.id+'-'+pick.frame]
  if(!image)throw Error()
  const ans=await seeImage(client,image)
  current.push({...pick,color:ans.choice})
 }
 const evidence={task:'Place the red cylinder and the blue cube into the storage box. Leave all other objects outside the box.',
  current,priorColors:trainEpisodes.find(x=>x.id===ep.comparison?.first&&x.group===ep.group&&x.id<ep.id)?.picks.map(x=>x.color)??[],
  displacement:ep.displacement??''}
 const proposal=await propose(client,evidence)
 const score=await verify(client,evidence,instruction)
 const matched=score.choice==='supported'&&current.every((p,i)=>p.color===ep.picks[i].color)
 return {calls:count,matched,observed:current.map(p=>p.color),proposal:proposal.instruction,choice:score.choice,confidence:score.probabilities.supported}
}

export default async function operator(req:IncomingMessage & {body?:unknown},res:ServerResponse){
 const send=(status:number,data:object)=>{
  res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})
  res.end(JSON.stringify(data))
 }
 if(req.method==='GET')return send(200,{operations:['document','translate','recheck','dictate','dub','dubStatus','interview','provisionAnalyst','cowork'],authentication:'visitor key required',languages:languages.map(l=>l.code)})
 if(req.method!=='POST')return send(405,{error:'Use POST.'})
 if(req.headers.origin!=='https://'+req.headers.host||req.headers['x-kinetic']!=='1'||req.headers['sec-fetch-site']==='cross-site')return send(403,{error:'Open the review from this site.'})
 const key=req.headers.authorization?.match(/^Bearer ([!-~]{8,512})$/)?.[1]
 if(!key)return send(401,{error:'Enter your own Sarvam API key for a live request.'})
 if(req.headers['content-type']?.split(';')[0]!=='application/json'||Number(req.headers['content-length'])>3800000)return send(413,{error:'Use JSON and keep the file under 2.8 MB.'})
 try{
  let raw=req.body
  if(raw===undefined){
   const parts:Buffer[]=[];let size=0
   for await(const part of req){size+=part.length;if(size>3800000)return send(413,{error:'Too large.'});parts.push(part)}
   raw=Buffer.concat(parts).toString('utf8')
  }
  if(Buffer.isBuffer(raw))raw=raw.toString('utf8')
  if(typeof raw==='string'){try{raw=JSON.parse(raw)}catch{return send(400,{error:'Malformed JSON.'})}}
  const parsed=inputs.safeParse(raw)
  if(!parsed.success)return send(422,{error:'Check the action, input format, language and length limits.'})
  const q=parsed.data
  const reply=(result:object)=>{
   if(JSON.stringify(result).includes(key))throw Error()
   return send(200,result)
  }
  switch(q.kind){
   case 'dictate':return reply(await dictate(key,q.audio,q.language))
   case 'dub':return reply(await startDub(key,recording(q.audio),q.target))
   case 'dubStatus':return reply(await pollDub(key,q.job,q.target))
   case 'interview':return reply(await askReviewer(key,q))
   case 'provisionAnalyst':return reply(await provision(key))
   case 'cowork':return reply(await analyze(key,q.agent,q.metrics))
  }
  if(q.kind==='document'){
   const {text,pages}=await readDocument(q,key)
   return send(200,{text,pages})
  }
  if(q.kind==='translate')return send(200,{text:await translateCorrection(q,key)})
  const result=await recheck(q.episode,q.instruction,key)
  if(JSON.stringify(result).includes(key))throw Error()
  return send(200,result)
 }catch(err){
  if(err instanceof DocumentError)return send(err.status,{error:err.message})
  return send(502,{error:'Sarvam could not finish. Check the key and available credits. The current review is unchanged.'})
 }
}
