import {z} from 'zod'
import {asWave,maxSeconds} from '../src/reviewAudio.ts'
import {languages} from '../src/operatorLanguages.ts'
import {DocumentError} from './operator-document.ts'

const code=z.string().refine(s=>languages.some(l=>l.code===s))
const audio=z.string().min(32).max(641000)
const id=z.string().regex(/^[a-zA-Z0-9_-]{4,128}$/)
export const audioInputs=[
 z.strictObject({kind:z.literal('dictate'),language:code,audio}),
 z.strictObject({kind:z.literal('dub'),target:code.refine(s=>s!=='en-IN'),audio}),
 z.strictObject({kind:z.literal('dubStatus'),job:id,target:code.refine(s=>s!=='en-IN')}),
] as const

export function recording(b64:string){
 const bytes=Buffer.from(b64,'base64')
 if(bytes.length<32044||bytes.length>maxSeconds*32000+44||bytes.length%2||bytes.toString('base64')!==b64||
    !bytes.equals(asWave(bytes.subarray(44))))
  throw new DocumentError(422,'Use 1–15 seconds of mono 16 kHz PCM speech.')
 return bytes
}
export async function readSmall(r:Response,limit:number){
 if(!r.ok||!r.body||Number(r.headers.get('content-length'))>limit){
  if([401,403].includes(r.status))throw new DocumentError(403,'Check your Sarvam key and product access.')
  if([402,429].includes(r.status))throw new DocumentError(429,'Check available credits or retry later.')
  throw new DocumentError(502,'Provider request failed. Check your account before retrying.')
 }
 let size=0
 const blocks=[]
 for await(const part of r.body){if((size+=part.length)>limit)throw Error();blocks.push(Buffer.from(part))}
 return Buffer.concat(blocks)
}
export async function dictate(key:string,b64:string,language:string){
 const wav=recording(b64)
 const form=new FormData()
 form.append('file',new Blob([Uint8Array.from(wav)],{type:'audio/wav'}),'note.wav')
 form.append('language_code',language)
 form.append('style',JSON.stringify({preset:'clean',rules:'Preserve each stated object, destination, action verb, negation and pick order. Do not add any action or unstated evidence. Keep the original language.'}))
 form.append('vocabulary',JSON.stringify([{word:'gripper'},{word:'UR5'},{word:'SO-101'}]))
 const r=await fetch('https://api.sarvam.ai/v2/dictate',{method:'POST',headers:{'api-subscription-key':key},body:form,redirect:'error',signal:AbortSignal.timeout(25000)})
 const result=z.object({transcript:z.string().trim().max(1600),text:z.string().trim().max(1600),degraded:z.string().nullable(),model:z.string().max(90)}).parse(JSON.parse((await readSmall(r,32768)).toString()))
 if(!result.transcript||!result.text)throw new DocumentError(422,'No clear speech detected. Try a shorter, quieter recording.')
 return result
}

const root='https://api.sarvam.ai/dubbing/jobs'
const dubCode=(code:string)=>code==='od-IN'?'or-IN':code
export function signedStorage(value:string){
 const url=new URL(value)
 const blob=/^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/.test(url.hostname)&&url.searchParams.has('sig')
 const studioBucket=/^saas-prod-studio-app\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname)&&url.searchParams.has('X-Amz-Signature')
 if(url.protocol!=='https:'||url.username||url.password||url.port||(!blob&&!studioBucket))throw Error('Unexpected storage destination')
 return url
}
async function studio(key:string,path:string,body?:object){
 const r=await fetch(root+path,{method:body?'POST':'GET',headers:{'api-subscription-key':key,'content-type':'application/json'},
  body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(14000)})
 return JSON.parse((await readSmall(r,65000)).toString()).data
}

// Only operators' short voice notes travel to the studio. Camera archives stay local.
export async function startDub(key:string,source:Buffer,target:string,video=false){
 if(!video&&source.length>320044)throw new DocumentError(422,'Dub notes up to 10 seconds at a time.')
 const created=await studio(key,'',{src_lang:'en-IN',target_langs:[dubCode(target)],export_options:[video?'video':'audio','srt'],
  num_speakers:1,voice_cloning:false,voice_id:'ishita',editor_flow:false,job_name:'Kinetic operator review'})
 return uploadDub(key,created,source,video)
}
export async function uploadDub(key:string,created:{job_id:string,upload_url:string},source:Buffer,video:boolean){
 const job=id.parse(created.job_id)
 const r=await fetch(signedStorage(created.upload_url),{method:'PUT',headers:{...(signedStorage(created.upload_url).hostname.endsWith('.windows.net')?{'x-ms-blob-type':'BlockBlob'}:{}),'content-type':video?'video/mp4':'audio/wav'},
  body:Uint8Array.from(source),redirect:'error',signal:AbortSignal.timeout(15000)})
 if(!r.ok)throw new DocumentError(502,'Upload failed. Check your Content Studio job before trying again.')
 await studio(key,'/'+job+'/start',{})
 return {job}
}
export async function pollDub(key:string,job:string,target:string,video=false){
 const path='/'+id.parse(job)
 const state=await studio(key,path+'/live-status')
 if(!['queued','in_progress','completed','not_started','partial_failure'].includes(state.status))
  throw new DocumentError(422,'Content Studio could not finish the dub. Check the job in Sarvam.')
 const progress=Math.max(0,Math.min(100,Number(state.progress)||0))
 if(!['completed','partial_failure'].includes(state.status))return {progress}
 const rows=await studio(key,path+'/export-status')
 const ready=(format:string)=>rows.exports.find((e:any)=>e.export_type===format&&e.target_language===dubCode(target)&&!e.is_stale)
 const media=ready(video?'video':'audio'),captions=ready('srt')
 if([media,captions].some(e=>e?.status==='failed'))throw new DocumentError(422,'An export failed in Content Studio.')
 if([media,captions].some(e=>e?.status!=='completed'))return {progress}
 const download=async(url:string,max:number)=>readSmall(await fetch(signedStorage(url),{redirect:'error',signal:AbortSignal.timeout(18000)}),max)
 const bytes=await download(media.download_url,video?8000000:2900000)
 const srt=(await download(captions.download_url,24000)).toString('utf8')
 if(!srt.includes('-->')||(!video&&bytes.subarray(0,4).toString()!=='RIFF')||(video&&bytes.subarray(4,8).toString()!=='ftyp'))throw Error()
 return {progress:100,media:bytes.toString('base64'),srt}
}
