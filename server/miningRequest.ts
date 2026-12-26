import type {IncomingMessage} from 'node:http'
import {z} from 'zod'
import {maxJobBytes} from '../src/miningProtocol.ts'
import {MiningJobs,MiningError} from './miningJobs.ts'

const jobs=new MiningJobs()
const sweep=setInterval(()=>jobs.expire(),30_000)
sweep.unref()
let receiving=false

// server/start has already checked loopback, Host, Origin, POST and JSON.
// Only one large body may be decoded at a time. Keep polling lightweight.
export async function miningRequest(req:IncomingMessage,action:string,json:(code:number,data:object)=>void){
 const submit=action==='submit'
 if(submit&&receiving)return json(409,{error:'Another upload is being checked. Try again shortly.'})
 if(submit)receiving=true
 try{
  let size=0
  const chunks:Buffer[]=[]
  const limit=submit?maxJobBytes:2048
  for await(const chunk of req){
   size+=chunk.length
   if(size>limit)return json(413,{error:'Job too large. Prepare a smaller selection.'})
   chunks.push(chunk)
  }
  const raw=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const response=jobs.request(action,raw)
  return json(200,response)
 }catch(e){
  if(e instanceof MiningError)return json(e.code,{error:e.message})
  if(e instanceof z.ZodError||e instanceof SyntaxError)return json(400,{error:'Invalid job input or missing consent.'})
  return json(503,{error:'Local mining is unavailable. Check the station and its storage.'})
 }finally{if(submit)receiving=false}
}
