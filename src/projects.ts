import {fromField,localLog,queue,restoreReview,reviewFile,type Dataset} from './desk.ts'
import {collections,importFolder,loadField,type Key} from './field.ts'
import {digest} from './fileDigest.ts'
import {counts,isWorkFilter,reviewWork} from './reviewQueue.ts'

type Identity={id:string,name:string,version:number}
export type ProjectHandle=Identity&{saved:Dataset['checks'],episode:number,labels:boolean}
export type ProjectCard=Identity&{
 source:string,updated:number,episodes:number,frames:number,bytes:number,recorded?:boolean,
 pending:number,flagged:number,hold:number,confirmed:number,labels:boolean
 // Optional for v1 cards written before work queues. A fresh save recomputes it.
 work?:ReturnType<typeof counts>
}
type Piece={name:string,bytes:Blob}
type Input={kind:'reference',key:Key}|{kind:'log'|'folder',files:Piece[]}
type Snapshot={id:string,version:number,episode:number,labels:boolean,stamp:string,body:string}
const stores=['cards','reviews','inputs']
const unavailable='Browser storage is unavailable. You can still export your review JSON.'
const stale='This project changed in another tab or was deleted. Save a separate copy to keep your edits.'
export const projectLimit=256*1024*1024
export function projectLink(id:string){return '/?station=project&id='+encodeURIComponent(id)}
export function projectError(error:unknown){
 if(error instanceof DOMException){
  if(error.name==='QuotaExceededError')return 'Not enough browser storage. Free some space or export your review JSON.'
  if(error.name==='NotReadableError')return 'The original file changed or is unavailable. Reopen the recording before saving.'
  return unavailable
 }
 return error instanceof Error?error.message:unavailable
}

// No database is opened by intake or the default review. Transactions are short.
// Files are detached and checked before a write. Reads verify the sources after committing.
async function transact<T>(names:string[],mode:IDBTransactionMode,
 run:(tx:IDBTransaction,done:(value:T)=>void,fail:(e:Error)=>void)=>void):Promise<T>{
 if(!globalThis.indexedDB)throw Error(unavailable)
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{
  const req=indexedDB.open('kinetic-projects',1)
  let blocked=false
  req.onupgradeneeded=()=>{for(const name of stores)req.result.createObjectStore(name)}
  req.onsuccess=()=>{if(blocked)req.result.close();else resolve(req.result)}
  req.onerror=()=>reject(req.error)
  req.onblocked=()=>{blocked=true;reject(Error('Close the other Kinetic tabs, then try again.'))}
 })
 try{
  return await new Promise<T>((resolve,reject)=>{
   const tx=db.transaction(names,mode)
   let result:T,reason:Error|undefined
   tx.oncomplete=()=>resolve(result)
   tx.onabort=()=>reject(reason??tx.error??Error(unavailable))
   const fail=(e:Error)=>{reason=e;tx.abort()}
   try{run(tx,value=>{result=value},fail)}catch(e){fail(e as Error)}
  })
 }finally{db.close()}
}

export async function listProjects(){
 return transact<ProjectCard[]>(['cards'],'readonly',(tx,done)=>{
  const req=tx.objectStore('cards').getAll()
  req.onsuccess=()=>done(req.result.sort((a,b)=>b.updated-a.updated))
 })
}
export async function deleteProject(card:ProjectCard){
 return transact<void>(stores,'readwrite',(tx,done,fail)=>{
  const read=tx.objectStore('cards').get(card.id)
  read.onsuccess=()=>{
   if(read.result?.version!==card.version)return fail(Error('The project changed. Check the latest version before deleting.'))
   for(const store of stores)tx.objectStore(store).delete(card.id)
   done()
  }
 })
}

function stamp(data:Dataset){
 const field=data.field,ann=field?.annotations?.run??''
 if(field?.key&&!field.files)return ['reference',field.key,field.pack.revision,ann].join('/')
 if(field?.files&&field.manifestHash)return ['folder',field.manifestHash,ann].join('/')
 if(data.file&&data.logSha256)return 'log/'+data.logSha256
 throw Error('Open an original recording before saving a project.')
}
export function projectInputs(data:Dataset){
 const f=data.field
 if(f?.files&&f.documents){
  const clips=f.pack.episodes.flatMap(e=>e.cameras.map(c=>f.files!.get(c.file)!))
  return [...f.documents,...clips]
 }
 return data.file?[data.file]:[]
}
export function projectBytes(data:Dataset){return projectInputs(data).reduce((n,f)=>n+f.size,0)}
async function copySource(data:Dataset):Promise<Input>{
 if(data.field?.key&&!data.field.files)return {kind:'reference',key:data.field.key}
 if(projectBytes(data)>projectLimit)throw Error('This project exceeds the 256 MiB local copy limit. Export the review and keep the original folder.')
 const files:Piece[]=[]
 // Never copy a folder wholesale. The intake may also contain unrelated recordings.
 const hashes=new Map(data.field?.pack.episodes.flatMap(ep=>ep.cameras.map(c=>[c.file,c.sha256] as const)))
 for(const f of projectInputs(data)){
  const bytes=await f.arrayBuffer()
  const expected=data.file?data.logSha256:hashes.get(f.name)??(f===data.field?.documents?.[0]?data.field.manifestHash:undefined)
  if(expected&&await digest(bytes)!==expected)throw Error('A recording changed after opening. Open the original data again.')
  if(f.name==='kinetic-labels.json'&&data.field?.annotations){
   const {run,...raw}=JSON.parse(new TextDecoder().decode(bytes))
   if(run!==data.field.annotations.run||await digest(new TextEncoder().encode(JSON.stringify(raw)).buffer)!==run)
    throw Error('The label file changed. Open the original data again.')
  }
  files.push({name:f.name,bytes:new Blob([bytes],{type:f.type})})
 }
 if(!files.length)throw Error('The recording is unavailable. Reopen your data and try again.')
 return {kind:data.file?'log':'folder',files}
}
export function projectReview(data:Dataset){
 const review=reviewFile(data)
 return JSON.stringify({...review,episodes:review.episodes.map(({issues,...rest})=>rest)})
}
function snapshot(data:Dataset,labels:boolean,identity:Identity):Snapshot{
 return {id:identity.id,version:identity.version,episode:data.episode,labels,stamp:stamp(data),body:projectReview(data)}
}
function summarize(data:Dataset,identity:Identity):ProjectCard{
 const labels=!!data.field?.annotations
 const work=counts(reviewWork(data,labels))
 return {...identity,recorded:!!data.field,updated:Date.now(),source:data.field?.pack.local?'Local · '+data.field.pack.revision.slice(0,12):data.field?.pack.repo??data.name,bytes:projectBytes(data),
  episodes:data.report.episodeCount,frames:data.report.frameCount,labels,
  pending:queue(data,'pending',labels).length,flagged:queue(data,'flagged',labels).length,
  hold:queue(data,'hold',labels).length,confirmed:labels?work.kept:0,work}
}
// A name always creates a fresh project, including explicit conflict resolution.
// Updates compare the version and source in the same transaction as the write.
type Guard=Pick<ProjectHandle,'id'|'version'>
export const recheck='A project changed or was deleted. Reopen the latest projects and run the comparison again.'
export async function saveProject(data:Dataset,labels:boolean,name?:string,guards:Guard[]=[]):Promise<ProjectHandle>{
 const prior=name===undefined?data.project:undefined
 const title=(name??prior?.name??'').trim()
 if(!title||title.length>80)throw Error('Choose a project name between 1 and 80 characters.')
 const identity={name:title,id:prior?.id??crypto.randomUUID(),version:(prior?.version??0)+1}
 const review=snapshot(data,labels,identity),card=summarize(data,identity)
 const source=prior?undefined:await copySource(data)
 await transact<void>(prior?stores.slice(0,2):stores,'readwrite',(tx,done,fail)=>{
  const reviews=tx.objectStore('reviews')
  // Enforce comparison snapshots in the same transaction that creates the
  // filtered project, including any edits made while copying large clips.
  for(const guard of guards){
   const read=reviews.get(guard.id)
   read.onsuccess=()=>{if(read.result?.version!==guard.version)fail(Error(recheck))}
  }
  const request=reviews.get(identity.id)
  request.onsuccess=()=>{
   const old=request.result as Snapshot|undefined
   if(prior?old?.version!==prior.version||old.stamp!==review.stamp:!!old)return fail(Error(stale))
   if(source)tx.objectStore('inputs').add(source,identity.id)
   reviews.put(review,identity.id)
   tx.objectStore('cards').put(card,identity.id)
   done()
  }
 })
 return {...identity,saved:data.checks,episode:data.episode,labels}
}
// Rebuild derived counts after opening a verified legacy project. A simultaneous
// save or delete always wins. Review data and project timestamps stay untouched.
async function refreshCounts(card:ProjectCard,data:Dataset){
 const current=summarize(data,{name:card.name,id:card.id,version:card.version})
 await transact<void>(['cards'],'readwrite',(tx,done)=>{
  const store=tx.objectStore('cards'),request=store.get(card.id)
  request.onsuccess=()=>{
   if(request.result?.version===card.version&&!request.result?.work)
    store.put({...current,updated:card.updated},card.id)
   done()
  }
 })
}
export async function loadProject(id:string,filter?:string|null,options:{motion?:boolean,resume?:boolean,comparison?:boolean}={}):Promise<Dataset>{
 const missing='Project unavailable in this browser. Check the original site and browser profile, or reopen your data.'
 if(!/^[a-f0-9-]{36}$/.test(id))throw Error(missing)
 const [card,review,input]=await transact<[ProjectCard,Snapshot,Input]>(stores,'readonly',(tx,done)=>{
  const [a,b,c]=stores.map(store=>tx.objectStore(store).get(id))
  c.onsuccess=()=>done([a.result,b.result,c.result])
 })
 if(!card||!review||!input||card.id!==id||review.id!==id||review.version!==card.version)throw Error(missing)
 if(options.comparison&&input.kind==='log')throw Error('Choose a LeRobot project with recorded episodes.')
 let fresh:Dataset
 if(input.kind==='reference'){
  if(!Object.hasOwn(collections,input.key))throw Error(missing)
  fresh=fromField(await loadField(input.key))
 }else{
  const files=input.files.map(f=>new File([f.bytes],f.name,{type:f.bytes.type}))
  fresh=input.kind==='log'?await localLog(files[0]):fromField(await importFolder(files))
 }
 if(stamp(fresh)!==review.stamp)throw Error('This recording or its labels changed. Reopen the original version to continue.')
 let body=review.body
 // Legacy folder projects already stored the verified manifest hash in the
 // stamp above. Upgrade only after recomputing it from the independent copy.
 if(input.kind==='folder'){
  const record=JSON.parse(body)
  if(record?.fieldSha256===undefined)body=JSON.stringify({...record,fieldSha256:fresh.field!.manifestHash})
 }
 const restored=restoreReview(fresh,body)
 const project={id,name:card.name,version:card.version,episode:review.episode,labels:review.labels,saved:restored.checks}
 // Rebuilding derived counts is best effort on read-only or low-storage profiles.
 if(!options.comparison&&!card.work)await refreshCounts(card,restored).catch(()=>{})
 const candidates=filter&&(isWorkFilter(filter)||['pending','flagged','hold','linked','repeats'].includes(filter))?
  queue(restored,filter,!options.motion&&!!restored.field?.annotations):[]
 const target=(options.resume?candidates.find(row=>row.n===review.episode):undefined)??candidates[0]
 return {...restored,project,episode:target?.n??(restored.report.episodes[review.episode]?review.episode:restored.episode)}
}
