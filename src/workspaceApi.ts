import type {Take} from './archive.ts'
import {receiveArchive,type Progress} from './releaseDownload.ts'
import type {AuditReport} from './forensics.ts'

export type User={id:string,name:string,role:'owner'|'operator'|'reviewer'}
export type Project={id:string,name:string,created:string,total:number,pending:number,seeded:boolean}
export type Item={
 id:string,projectId:string,takeId:string,version:number,created:string,submittedBy:string,
 origin:Take['origin'],simulated:boolean,task:Take['command']['task'],source:Take['command']['source'],
 result:Take['result'],audit:AuditReport['level'],reason:string,hold:boolean,finalFramePass:boolean,
 review:Take['review'],reviewedBy:string|null,reviewedAt:string|null,note:string,
 claim:{userId:string,name:string,expires:string}|null,sha256:string,captureSha256?:string
 batchRef?:{id:string,item:number,total:number}
 parentTakeId?:string
}
export type Event={id:number,at:string,actor:string,action:string,itemId:string|null,detail:string}
export type Release={id:string,created:string,createdBy:string,count:number,sha256:string}
export type Snapshot={items:Item[],events:Event[],releases:Release[]}
type Session={token:string,user:User}
export type Responses={
 status:{available:boolean,initialized:boolean,user:User|null},
 setup:Session,login:Session,join:Session,logout:{ok:true},
 invite:{code:string,expires:string},members:{members:(User&{revoked:boolean})[]},revoke:{ok:true},
 projects:{projects:Project[]},create:{project:Project},list:Snapshot,
 seed:{ids:string[]},submit:{ids:string[]},open:{take:Take,report:AuditReport,item:Item},bundle:{bundle:string},
 transfer:{state:'created'|'present'|'conflict',item:Item},
 retryFrame:{takeId:string,at:number,jpeg:string},
 claim:{item:Item},release:{item:Item},decide:{item:Item},publish:{release:Release},manifest:{manifest:unknown}
}
const key='kinetic-workspace-session-v1'
let token:string|undefined
function teamToken(){
 if(token===undefined){
  try{token=sessionStorage.getItem(key)??''}catch{token=''}
 }
 return token
}
export function setTeamToken(value:string){
 token=value
 try{if(value)sessionStorage.setItem(key,value);else sessionStorage.removeItem(key)}catch{/* In-memory session only. */}
}
export class TeamError extends Error{
 constructor(message:string,readonly status:number){super(message)}
}
async function post(action:keyof Responses|'archive',body:unknown,signal:AbortSignal){
 const session=teamToken()
 const response=await fetch('/api/team/'+action,{
  method:'POST',headers:{'Content-Type':'application/json',...(session?{Authorization:'Bearer '+session}:{})},
  body:JSON.stringify(body),redirect:'error',signal
 }).catch(()=>{throw new TeamError('Station unavailable. Check your connection and refresh the queue before retrying.',0)})
 if(!response.ok){
  if(response.status===401&&token===session)setTeamToken('')
  const data=await response.json().catch(()=>null)
  throw new TeamError(typeof data?.error==='string'?data.error:'Workspace request failed.',response.status)
 }
 return response
}
export async function team<T extends keyof Responses>(action:T,body:unknown={},signal?:AbortSignal):Promise<Responses[T]>{
 const timeout=AbortSignal.timeout(action==='submit'||action==='transfer'||action==='seed'?120000:30000)
 const response=await post(action,body,signal?AbortSignal.any([signal,timeout]):timeout)
 return response.json().catch(()=>{throw new TeamError('Unexpected station response.',502)})
}
export async function teamArchive(release:Release,signal:AbortSignal,progress?:Progress){
 const timeout=AbortSignal.timeout(180000)
 const transfer=AbortSignal.any([signal,timeout])
 try{
  transfer.throwIfAborted()
  const response=await post('archive',{id:release.id,sha256:release.sha256,confirm:true},transfer)
  return await receiveArchive(response,release.sha256,transfer,progress)
 }catch(error){
  if(timeout.aborted)throw new TeamError('The ZIP timed out. Retry or save the files individually.',408)
  throw error
 }
}
