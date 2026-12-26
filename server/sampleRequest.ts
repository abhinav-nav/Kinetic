import type {IncomingMessage,ServerResponse} from 'node:http'
import {Rehearsals} from './rehearsal.ts'
import {ProjectError} from './projects.ts'

// The local gateway has already required the correct Host, Origin, JSON
// type and POST method. This handler never receives a permanent Identity
// or file-backed database and has its own request budget.
const rehearsals=new Rehearsals()
const limit=1024
let since=0,requests=0
export async function sampleRequest(req:IncomingMessage,res:ServerResponse,action:string){
 const send=(code:number,value:unknown)=>{
  if(res.destroyed||res.headersSent)return
  res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'})
  res.end(JSON.stringify(value))
 }
 const tooLarge=()=>send(413,{error:'Sample requests are limited to 1 KiB.'})
 if(Date.now()-since>=60000){requests=0;since=Date.now()}
 if(++requests>300)return send(429,{error:'Too many sample requests. Try again in a minute.'})
 const token=req.headers.authorization?.match(/^Bearer (kd1_[A-Za-z0-9_-]{43})$/)?.[1]??''
 if(req.headers.authorization!==undefined&&!token)return send(401,{error:'A sample session is required.'})
 if(Number(req.headers['content-length'])>limit)return tooLarge()
 try{
  let size=0
  const chunks:Buffer[]=[]
  for await(const chunk of req){
   size+=chunk.length
   if(size>limit)return tooLarge()
   chunks.push(chunk)
  }
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return send(200,await rehearsals.handle(action,body,token))
 }catch(err){
  if(err instanceof ProjectError)return send(err.status,{error:err.message})
  if(err instanceof SyntaxError)return send(400,{error:'Expected a JSON request.'})
  return send(503,{error:'The sample station could not complete this request.'})
 }
}
