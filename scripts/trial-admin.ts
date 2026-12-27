// Production-only maintenance. Existing counters must never be reset or recreated here.
import {get,put} from '@vercel/blob'
import {path,trialEnd,type Ledger} from '../server/trial.ts'
const command=process.argv[2]??'status'
if(!['status','pause'].includes(command))throw Error('Expected status or pause.')
try{
 const row=await get(path,{access:'private',useCache:false})
 if(!row||row.statusCode!==200||!row.blob.etag||row.blob.size>65536)throw Error()
 const data:Ledger=await new Response(row.stream).json()
 if(data.version!==1||!Number.isInteger(data.voice)||!Number.isInteger(data.actions))throw Error()
 if(command==='pause'&&!data.paused){
  data.paused=true
  await put(path,JSON.stringify(data),{access:'private',contentType:'application/json',ifMatch:row.blob.etag,addRandomSuffix:false})
 }
 console.log({paused:!!data.paused,expired:Date.now()>=trialEnd,reservedVoice:data.voice,reservedOther:data.actions})
}catch{console.error('Unable to confirm private counter state. Check Blob access and retry.');process.exitCode=1}
