import {digest} from './fileDigest.ts'
import {guess,kindOf} from './projectImport.ts'
import {assetKey,sha,splitOf,type Asset,type Dataset,type Project} from './studioProject.ts'

export type FileMap=Map<string,File>

// A run can share the numeric snapshot with a different evidence list.
// Retain only handles named by the active run, in their original input order.
export function linkedEvidence(assets:Asset[],files:FileMap):FileMap{
 const allowed=new Set(assets.map(assetKey))
 return new Map([...files].filter(([key])=>allowed.has(key)))
}

async function fingerprint(file:File){
 if(file.size>256*1024*1024||!file.size)throw Error('Use a nonempty attachment up to 256 MiB per file.')
 return digest(await file.arrayBuffer())
}

export async function fileAssets(d:Dataset|undefined,input:File[],current:Asset[]=[],map:FileMap=new Map()){
 const assets=current.slice(),files=new Map(map)
 for(const [i,file] of input.entries()){
  const hash=await fingerprint(file)
  // A recording defines a new episode only in media-only projects. Attached
  // evidence, e.g. a shared procedure, can legitimately repeat across episodes.
  if(!d&&assets.some(a=>a.digest===hash))throw Error('Duplicate recordings detected. Select each recording only once and inspect the files again.')
  const key=assetKey({digest:hash,file:file.name})
  if(files.has(key))throw Error('Duplicate attachment. Choose each file once. Give identical copies for separate episodes different filenames.')
  if(!assets.some(a=>assetKey(a)===key)){
   if(assets.length>=512)throw Error('Attach up to 512 files.')
   const id=d?guess(file.name,d.episodes):i
   assets.push({kind:kindOf(file),id,file:file.name,name:file.name.slice(0,72),offset:0,digest:hash})
  }
  files.set(key,file)
 }
 return {assets,files}
}

export async function matchEvidence(assets:Asset[],input:File[],current:FileMap=new Map()){
 const files=new Map(current)
 for(const file of input){
  const hash=await fingerprint(file)
  const matches=assets.filter(a=>a.digest===hash)
  if(!matches.length)throw Error('Evidence differs. Reconnect only matching files, then attach new evidence.')
  // Preserve the ability to move or rename a unique file. For shared content
  // require the filename too, so one copy cannot reconnect another episode.
  const saved=matches.length===1?matches[0]:matches.find(a=>a.file===file.name)
  if(!saved)throw Error('Several attachments have the same content. Reconnect each copy with its original filename.')
  const key=assetKey(saved)
  if(!files.has(key))files.set(key,file)
 }
 return files
}

async function mediaDataset(p:Project,recordings:Asset[]):Promise<Dataset>{
 const episodes=recordings.map((a,id)=>({id,task:'',label:a.file,group:String(id),state:[],action:[],times:[],split:'train' as const}))
 const source=await sha(JSON.stringify(recordings.map(a=>a.digest)))
 return {source,units:[],fps:p.profile.fps,states:[],actions:[],episodes}
}

export async function mediaProject(p:Project,input:File[],reconnect=false){
 if(reconnect){
  const originals=p.assets.slice(0,p.split.train.length)
  const d=await mediaDataset(p,originals)
  if(await sha(JSON.stringify(d))===p.snapshot){
   const files=await matchEvidence(p.assets,input)
   if(originals.some(a=>!files.has(assetKey(a))))throw Error('Select all '+originals.length+' original recordings together. Extra evidence can be added later.')
   return {p,d,files,originals:[]}
  }
 }
 if(input.length>500)throw Error('Choose up to 500 recordings per media project.')
 const {assets,files}=await fileAssets(undefined,input)
 const d=await mediaDataset(p,assets)
 const snapshot=await sha(JSON.stringify(d))
 if(reconnect){
  // An original was removed from the evidence list. Verify the old ordered
  // recording set against the saved snapshot without reattaching removed files.
  if(snapshot!==p.snapshot)throw Error('Reconnect the original recordings in their original order, without extra evidence.')
  for(const key of files.keys())if(!p.assets.some(a=>assetKey(a)===key))files.delete(key)
  return {p,d,files,originals:[]}
 }
 const media:Project={...p,split:splitOf(d),source:{kind:'media',label:'Media review',digest:d.source},snapshot,mapping:[],assets,decisions:[]}
 return {p:media,d,files,originals:[]}
}
