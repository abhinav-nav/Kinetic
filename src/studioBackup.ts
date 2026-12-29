import {strToU8,zipSync} from 'fflate'
import type {archiveMembers} from './robotArchive.ts'
import {comparisonProjects,referenceHash,type CaseId} from './runComparison.ts'
import {openBundle,parseProject,sameRunSettings,type Dataset,type Project} from './studioProject.ts'
import {attach,indexedFiles,local,normalize,splitFiles,type Table} from './projectImport.ts'
import {matchEvidence,mediaProject,type FileMap} from './projectEvidence.ts'

export type Active={p:Project,d?:Dataset,t?:Table,files:FileMap,originals:File[]}
export type OriginalBackup={project:Project,files:File[],comparison?:{id:CaseId,data:Dataset}}
type Members=Awaited<ReturnType<typeof archiveMembers>>
const limit=64*1024**2
const invalid='Incomplete Kinetic backup. Open the original ZIP or reconnect the original dataset.'
const numbered=/^original\/(0|[1-9]\d*)\/(.+)$/
function relative(path:string){
 if(!path||path.split('/').some(part=>!part||part==='.'||part==='..')||/[\\\u0000-\u001f]/.test(path))throw Error('Use unique relative paths in the Kinetic backup.')
 return path
}

export async function backupZip(config:string,files:File[]){
 if(!files.length||files.reduce((n,f)=>n+f.size,0)>limit)throw Error('Select original files totaling at most 64 MiB for this optional archive.')
 const entries:Record<string,Uint8Array>=Object.create(null)
 entries['project.json']=strToU8(config)
 for(const [i,f] of files.entries()){
  const path=relative(f.webkitRelativePath||f.name)
  entries['original/'+i+'/'+path]=new Uint8Array(await f.arrayBuffer())
 }
 return new Blob([zipSync(entries,{level:0}).slice().buffer],{type:'application/zip'})
}

const types:Record<string,string>={mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',wav:'audio/wav',mp3:'audio/mpeg',
 m4a:'audio/mp4',ogg:'audio/ogg',pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',txt:'text/plain'}
function originalFile(path:string,source:Blob|ArrayBuffer){
 const name=relative(path).split('/').at(-1)!
 const type=types[name.split('.').at(-1)!.toLowerCase()]||'application/octet-stream'
 const file=new File([source],name,{type})
 if(path!==name)Object.defineProperty(file,'webkitRelativePath',{value:path})
 return file
}

export async function readBackup(members:Members):Promise<OriginalBackup|undefined>{
 // The Run page combines a portable project with two policy downloads.
 // Only the project and case selection enter Studio. Never load a saved score or executable.
 const summary=members.find(m=>m.path==='comparison.json')
 const portable=members.find(m=>m.path==='restored.kproject')
 if(summary&&portable){
  const mismatch='Invalid training comparison. Open the original comparison ZIP or restored.kproject.'
  if(summary.size>65536||portable.size>limit||members.filter(m=>['comparison.json','restored.kproject','project.json'].includes(m.path)).length!==2)throw Error(mismatch)
  const decoder=new TextDecoder('utf-8',{fatal:true})
  const text=decoder.decode(await summary.read())
  let info
  try{info=JSON.parse(text)}catch{throw Error(mismatch)}
  const id=info?.audit?.id
  if(info?.version!==1||info.snapshot!==referenceHash||id!==20&&id!==50)throw Error(mismatch)
  const {project,data}=await openBundle(decoder.decode(await portable.read()))
  if(!sameRunSettings(project,comparisonProjects(project,id).restored))throw Error(mismatch)
  return {project,files:[],comparison:{id,data}}
 }
 const config=members.find(m=>m.path==='project.json')
 if(!config||!members.some(m=>m.path.startsWith('original/')))return
 if(config.size>4*1024**2||members.length<2||members.length>1025)throw Error(invalid)
 const ordered=members.filter(m=>m!==config).map(m=>{
  const match=numbered.exec(m.path)
  if(!match)throw Error(invalid)
  return {index:Number(match[1]),path:relative(match[2]),entry:m}
 }).sort((a,b)=>a.index-b.index)
 if(ordered.some((x,i)=>x.index!==i)||ordered.reduce((n,x)=>n+x.entry.size,0)>limit)throw Error(invalid)
 const project=parseProject(new TextDecoder().decode(await config.read()))
 const files:File[]=[]
 for(const {path,entry} of ordered)files.push(originalFile(path,(await entry.read()).slice().buffer))
 return {project,files}
}

// Older Studio versions instructed users to unzip, open project.json and
// choose original/. Strip the numbered wrapper only when it is not itself
// the user's source layout. The restored result must still match the snapshot.
export async function extractedOriginals(input:File[],tables:File[],project:Project){
 if(!tables.length||!input.length)return
 const parts=input.map(f=>numbered.exec(f.webkitRelativePath?.replace(/^[^/]+\/original\//,'original/')||''))
 if(parts.some(m=>!m)||(await indexedFiles(tables)).digest===project.source.digest)return
 const files=input.map((f,i)=>({index:Number(parts[i]![1]),file:originalFile(parts[i]![2],f)})).sort((a,b)=>a.index-b.index)
 if(files.some((item,i)=>item.index!==i))throw Error(invalid)
 return {project,files:files.map(f=>f.file)}
}

export async function reconnectDataset(p:Project,batch:Table){
 const groups=normalize(batch,p.mapping,p.profile.fps).episodes.filter(e=>p.split.validation.includes(e.id)).map(e=>e.group)
 return (await attach(p,batch,p.mapping,p.profile.fps,true,groups)).data
}

export async function restoreBackup(backup:OriginalBackup,current?:Active):Promise<Active>{
 if(backup.comparison){
  if(current)throw Error('Use Open project file to open a comparison as a separate project.')
  return {p:backup.project,d:backup.comparison.data,files:new Map(),originals:[]}
 }
 const p=current?.p??backup.project
 if(p.snapshot!==backup.project.snapshot||p.source.digest!==backup.project.source.digest)throw Error('Different data or split. Choose the backup for this project.')
 const {tables,media}=splitFiles(backup.files)
 if(tables.length+media.length!==backup.files.length)throw Error(invalid)
 if(p.source.kind==='media'&&!current?.d)return mediaProject(p,backup.files,true)
 const files=await matchEvidence(p.assets,media,current?.files)
 if(p.source.kind==='local'&&tables.length){
  const t=await local(tables)
  const d=await reconnectDataset(p,t)
  return {p,t,d,files,originals:tables}
 }
 // Portable projects may have only camera originals. Remote conversions
 // always require a new, explicit user action before any network transfer.
 return {...current,p,files,originals:current?.originals??tables}
}
