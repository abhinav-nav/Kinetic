import {DatabaseSync} from 'node:sqlite'
import {chmodSync,existsSync,lstatSync,mkdirSync} from 'node:fs'
import type {IncomingMessage,ServerResponse} from 'node:http'
import {resolve} from 'node:path'
import {z} from 'zod'
import {Identity,IdentityError} from './identity.ts'
import {ProjectError,Projects} from './projects.ts'
import {RecheckError} from './recheck.ts'
import {sendArchive} from './releaseZip.ts'

const accounts=new Set(['setup','join','login','logout','invite','members','revoke'])
export function openStation(dir:string){
 mkdirSync(dir,{mode:0o700,recursive:true})
 const file=resolve(dir,'workspace.sqlite')
 if(!lstatSync(dir).isDirectory()||(existsSync(file)&&!lstatSync(file).isFile()))throw Error('Invalid storage path')
 const db=new DatabaseSync(file)
 try{
  chmodSync(file,0o600)
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
  const identity=new Identity(db),projects=new Projects(db)
  return {db,identity,projects}
 }catch(e){db.close();throw e}
}

let service:ReturnType<typeof openStation>|undefined
function station(){
 return service??=openStation(resolve(process.env.KINETIC_TEAM_DIR||'.runtime/team'))
}
let since=0,requests=0,uploads=0
const bodyLimit=38*1024*1024
// The parent HTTP gateway has checked the local Host, Origin and JSON type.
// Re-check access before accepting large payloads and after pixel work.
export async function teamRequest(req:IncomingMessage,res:ServerResponse,action:string){
 const send=(code:number,data:unknown)=>{
  if(res.destroyed||res.headersSent)return
  const json=JSON.stringify(data)
  res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'})
  res.end(json)
 }
 const upload=action==='submit'||action==='transfer'
 let reserved=false
 try{
  if(Date.now()-since>=60000){requests=0;since=Date.now()}
  if(++requests>300)return send(429,{error:'Too many workspace requests. Please wait a minute.'})
  const token=req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{1,100})$/)?.[1]??''
  if(token.startsWith('kd1_'))return send(401,{error:'Sample access only. Sign in to the team station.'})
  if(upload){
   station().identity.require(token,'owner','operator')
   if(uploads>=2)return send(429,{error:'Two submissions are already processing. Retry shortly.'})
   uploads++;reserved=true
  }
  const limit=upload?bodyLimit:8192
  if(Number(req.headers['content-length'])>limit)return send(413,{error:'Request exceeds the workspace size limit.'})
  let size=0
  const chunks:Buffer[]=[]
  for await(const chunk of req){
   size+=chunk.length
   if(size>limit)return send(413,{error:'Request exceeds the workspace size limit.'})
   chunks.push(chunk)
  }
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if(action==='status'&&!service&&!existsSync(resolve(process.env.KINETIC_TEAM_DIR||'.runtime/team','workspace.sqlite')))
   return send(200,{available:true,initialized:false,user:null})
  const {identity,projects}=station()
  if(action==='status')return send(200,{available:true,initialized:identity.initialized(),user:identity.user(token)})
  if(accounts.has(action))return send(200,await identity.handle(action,body,token))
  const auth=()=>identity.require(token)
  if(action==='archive')return await sendArchive(res,projects,body,auth)
  return send(200,await projects.handle(action,body,auth))
 }catch(error){
  if(error instanceof IdentityError||error instanceof ProjectError)return send(error.status,{error:error.message})
  if(error instanceof RecheckError)return send(error.code==='BUSY'?429:422,{error:error.message})
  if(error instanceof z.ZodError||error instanceof SyntaxError)return send(400,{error:'Check the workspace request and required fields.'})
  return send(503,{error:'Workspace unavailable. Check local storage and retry.'})
 }finally{if(reserved)uploads--}
}
