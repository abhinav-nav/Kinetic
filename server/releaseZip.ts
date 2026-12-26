import {createHash} from 'node:crypto'
import {once} from 'node:events'
import type {ServerResponse} from 'node:http'
import {setImmediate as yieldTurn} from 'node:timers/promises'
import {Zip,ZipPassThrough} from 'fflate'
import {z} from 'zod'
import {readRelease,maxTeamZipBytes,type TeamManifest} from '../src/checkRelease.ts'
import type {User} from '../src/workspaceApi.ts'
import {ProjectError,type Projects} from './projects.ts'

const request=z.strictObject({id:z.string().uuid(),sha256:z.string().regex(/^[a-f0-9]{64}$/),confirm:z.literal(true)})
const MiB=1024*1024
export const archiveLimit=maxTeamZipBytes
const tooLarge=()=>new ProjectError(413,'Release exceeds the ZIP limit. Download the manifest and individual files instead.')
type Auth=()=>User

// Store exactly one validated item at a time. Work in bounded chunks so a
// slow client cannot queue all the recordings in the HTTP write buffer.
// Pinned metadata also makes preflight and repeat exports byte-identical.
async function* zip(projects:Projects,release:TeamManifest,check:()=>void){
 const pending:Uint8Array[]=[]
 let fault:Error|undefined,complete=false
 const target=new Zip((err,bytes,last)=>{
  if(err){fault=err;return}
  if(bytes.length)pending.push(bytes)
  if(last)complete=true
 })
 function* flush(){
  if(fault)throw fault
  yield* pending
  pending.length=0
 }
 async function* file(name:string,text:string){
  const entry=new ZipPassThrough(name)
  entry.mtime=new Date(2000,0,1)
  entry.os=3
  entry.attrs=0o100600*65536
  target.add(entry)
  const bytes=Buffer.from(text)
  for(let start=0;start<bytes.length;start+=256*1024){
   if(start%MiB===0){
    if(start)await yieldTurn()
    check()
   }
   const end=Math.min(start+256*1024,bytes.length)
   entry.push(bytes.subarray(start,end),end===bytes.length)
   yield* flush()
  }
 }
 try{
  yield* file('release.json',JSON.stringify(release))
  for(const row of release.rows){
   await yieldTurn()
   check()
   const pair=projects.releasePair(release.projectId,row)
   yield* file('evidence/'+row.id+'.kinetic.json',pair.bundle)
   yield* file('audits/'+row.id+'.audit.json',pair.report)
  }
  check()
  target.end()
  yield* flush()
  if(!complete)throw Error('Incomplete archive')
 }finally{if(!complete)target.terminate()}
}

// Verify the entire frozen snapshot before committing HTTP headers. The
// second pass reads the same approved rows again, checking the live session
// and each row digest. No unencrypted temporary copy is written to disk.
export async function prepareArchive(projects:Projects,body:unknown,auth:Auth,signal:AbortSignal,limit=archiveLimit){
 const check=()=>{signal.throwIfAborted();auth()}
 check()
 const {id,sha256}=request.parse(body)
 const {manifest}=await projects.handle('manifest',{id},auth) as {manifest:unknown}
 let release:TeamManifest
 try{release=await readRelease(JSON.stringify(manifest))}
 catch{throw new ProjectError(409,'Frozen manifest failed verification.')}
 if(release.id!==id||release.sha256!==sha256)throw new ProjectError(409,'Release checksum changed. Verify the manifest before downloading.')
 if(release.rows.length>32766)throw tooLarge() // Two members per row, plus manifest, ZIP32.
 const hash=createHash('sha256')
 let size=0
 for await(const chunk of zip(projects,release,check)){
  size+=chunk.byteLength
  if(size>Math.min(limit,archiveLimit))throw tooLarge()
  hash.update(chunk)
 }
 check()
 return {id,sha256,size,archiveSha256:hash.digest('hex'),chunks:zip(projects,release,check)}
}

let busy=false
export async function sendArchive(res:ServerResponse,projects:Projects,body:unknown,auth:Auth){
 auth()
 if(busy)throw new ProjectError(429,'Another release download is active. Try again in a moment.')
 if(res.destroyed)return
 busy=true
 const controller=new AbortController()
 const abort=()=>controller.abort()
 const timer=setTimeout(abort,120_000)
 res.once('close',abort)
 const {signal}=controller
 try{
  const transfer=await prepareArchive(projects,body,auth,signal)
  signal.throwIfAborted()
  auth()
  res.writeHead(200,{
   'Content-Type':'application/zip','Cache-Control':'no-store',
   'Content-Disposition':'attachment; filename="kinetic-'+transfer.id+'.zip"',
   'Content-Length':transfer.size,
   'X-Kinetic-Release-Sha256':transfer.sha256,
   'X-Kinetic-Archive-Sha256':transfer.archiveSha256
  })
  for await(const bytes of transfer.chunks){
   signal.throwIfAborted()
   if(!res.write(bytes))await once(res,'drain',{signal})
  }
  res.end()
 }catch(error){
  if(res.headersSent){res.destroy();return}
  throw error
 }finally{
  clearTimeout(timer)
  res.off('close',abort)
  busy=false
 }
}
