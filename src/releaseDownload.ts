// Hold a single, bounded response buffer. Never hand a partial file to a
// browser download or create an object URL before the byte hash matches.
import {maxTeamZipBytes as limit} from './checkRelease.ts'
const sha=/^[0-9a-f]{64}$/
export type Transfer={phase:'receiving'|'checking',bytes:number,total:number}
export type ArchiveFile={blob:Blob,sha256:string}
export type Progress=(value:Transfer)=>void

export async function receiveArchive(response:Response,releaseSha:string,signal:AbortSignal,progress?:Progress):Promise<ArchiveFile>{
 const reader=response.body?.getReader()
 if(!reader)throw Error('The station returned an empty ZIP. Retry the export.')
 const cancel=()=>{void reader.cancel().catch(()=>{})}
 signal.addEventListener('abort',cancel,{once:true})
 try{
  signal.throwIfAborted()
  const mime=response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  const hash=response.headers.get('X-Kinetic-Archive-Sha256')??''
  const length=response.headers.get('Content-Length')??''
  const total=Number(length)
  if(response.status!==200||mime!=='application/zip')throw Error('The station did not return a complete ZIP response.')
  if(!sha.test(releaseSha)||response.headers.get('X-Kinetic-Release-Sha256')!==releaseSha)
   throw Error('The ZIP belongs to a different release. Refresh the project and verify the manifest.')
  if(!sha.test(hash)||!/^\d+$/.test(length)||!Number.isSafeInteger(total)||total<22)
   throw Error('Missing or invalid ZIP size or checksum. Refresh and retry.')
  if(total>limit)throw Error('This ZIP exceeds 128 MiB. Verify the manifest and save the files individually.')
  const data=new Uint8Array(total)
  let bytes=0,reported=0
  progress?.({phase:'receiving',bytes,total})
  for(;;){
   signal.throwIfAborted()
   const part=await reader.read().catch(()=>{throw Error('ZIP transfer interrupted. Retry the export.')})
   signal.throwIfAborted()
   if(part.done)break
   if(part.value.length>total-bytes)throw Error('The ZIP exceeded its declared size. Retry the export.')
   data.set(part.value,bytes)
   bytes+=part.value.length
   if(bytes-reported>=Math.max(256*1024,total/100)){
    reported=bytes
    progress?.({phase:'receiving',bytes,total})
   }
  }
  if(bytes!==total)throw Error('Incomplete ZIP. Retry the export.')
  progress?.({phase:'checking',bytes,total})
  const result=await crypto.subtle.digest('SHA-256',data)
  signal.throwIfAborted()
  const actual=Array.from(new Uint8Array(result),x=>x.toString(16).padStart(2,'0')).join('')
  if(hash!==actual)throw Error('The ZIP checksum failed. Retry the export or save the files individually.')
  return {blob:new Blob([data],{type:'application/zip'}),sha256:actual}
 }catch(error){
  cancel()
  throw error
 }finally{
  signal.removeEventListener('abort',cancel)
  reader.releaseLock()
 }
}
