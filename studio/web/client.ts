export type Session={workspace:string,managed:boolean,retentionDays:number,maxUpload:number}
export type Run={id:string,live:number,name:string,source:string,saved:number,status:'receiving'|'queued'|'running'|'stopping'|'ready'|'failed'|'cancelled',progress:number,message:string,epochs:number,created:number,completed:number,sha256:string}
export type Model={nmae:number,mae:number,rmse:number,curve:{epoch:number,train:number,validation:number}[],channels:{name:string,nmae:number,mae:number}[]}
export type Report={
 name:string,states:string[],actions:string[],history:number,fps:number,epochs:number,
 split:{trainGroups:number,validationGroups:number,train:number[],validation:number[]},
 counts:{episodes:number,frames:number,trainFrames:number,validationFrames:number,curatedFrames:number,removedFrames:number,heldEpisodes:number},
 models:{baseline:Model,unfiltered:Model,curated:Model},
 curation:{removed:{id:number,frames:number,reason:string}[],rules:string[]},
 preview:{episode:number,frames:number[],actual:number[][],states:number[][],unfiltered:number[][],curated:number[][]},
 semantic:{mode:string,modelCalls?:Record<string,number>,successfulCalls?:number,models:string[],calls:number,labeled:number,holds:number,semanticHolds:number,recoveries:number,note:string,
 samples:{episode:number,kind:string,instruction:string,hold:string}[]},caveats:string[],
 input:{sha256:string,source:string,provenance:unknown}
}
export const done=(r:Run)=>['ready','failed','cancelled'].includes(r.status)
export const count=(v:number)=>v.toLocaleString('en-US')
export const dates=(v:number)=>new Date(v*1000).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
export async function api<T>(path:string,method='GET',key?:string,payload?:unknown):Promise<T>{
 const response=await fetch('/v1'+path,{method,headers:{'X-Kinetic':'1',...(key?{Authorization:'Bearer '+key}:{}),
  ...(payload?{'Content-Type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined})
 const result=await response.json().catch(()=>({detail:'Could not reach Kinetic. Reconnect and try again.'}))
 if(!response.ok)throw Error(result.detail||'Please try again.')
 return result
}
export function selectFiles(files:File[]){
 return files.filter(file=>{
  const parts=file.webkitRelativePath.split('/').slice(1)
  const path=parts.join('/')
  return parts.every(p=>p&&!p.startsWith('.')&&!p.includes('\\'))&&(
   /^data\/.*\.parquet$|^meta\/.*\.(json|jsonl|parquet)$|^videos\/.*\.mp4$/.test(path)||
   /^(field-[\w-]+\.(mp4|json)|train\.csv|validation\.csv|manifest\.json|kinetic-labels\.json)$/.test(path))
 })
}
export function pack(files:File[],signal:AbortSignal,progress:(n:number)=>void){
 return new Promise<Blob>((resolve,reject)=>{
  const worker=new Worker('/studio-assets/folder.js',{type:'module'})
  signal.addEventListener('abort',()=>{worker.terminate();reject(Error('Cancelled'))},{once:true})
  worker.onmessage=({data})=>{
   if(data.packed){progress(data.packed);return}
   worker.terminate()
   if(data.error)reject(Error(data.error));else resolve(data.zip)
  }
  worker.onerror=()=>{worker.terminate();reject(Error('Could not read the folder. Try a ZIP.'))}
  worker.postMessage(files)
 })
}
export function submit(params:URLSearchParams,blob:Blob|undefined,signal:AbortSignal,update:(msg:string)=>void){
 return new Promise<Run>((resolve,reject)=>{
  const req=new XMLHttpRequest()
  req.open('POST','/v1/runs?'+params.toString())
  req.setRequestHeader('X-Kinetic','1')
  req.responseType='json'
  req.onabort=()=>reject(Error('Upload cancelled.'))
  req.onerror=()=>reject(Error('Upload interrupted. Check your connection and try again.'))
  req.upload.onprogress=e=>{if(e.lengthComputable)update('Uploading '+Math.round(e.loaded/e.total*100)+'%')}
  req.onload=()=>req.status===202?resolve(req.response):reject(Error(req.response?.detail||'Could not start the run. Check the file size and retry.'))
  signal.addEventListener('abort',()=>req.abort(),{once:true})
  req.send(blob)
 })
}
