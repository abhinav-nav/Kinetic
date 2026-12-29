import {BlobReader,Uint8ArrayWriter,ZipReader,type FileEntry} from '@zip.js/zip.js'
import {zipSync} from 'fflate'

const MiB=1024**2
const telemetry=/^(?:meta\/(?:info\.json|segment_tags\.json|tasks\.(?:jsonl|parquet)|episodes\.jsonl|episodes\/chunk-\d+\/file-\d+\.parquet)|data\/chunk-\d+\/(?:episode_\d+|file-\d+)\.parquet)$/
const camera=/^videos\/chunk-\d+\/([\w.-]{1,96})\/(episode_\d+\.mp4)$/
type Member={path:string,size:number,read:()=>Promise<Uint8Array>}
export type RobotArchive={
 file:File, members:string[], skipped:number, cameras:number, cameraBytes:number,
 cameraFiles:()=>Promise<File[]>
}
function fail(message:string):never{throw Error(message)}
function check(path:string){
 if(!path||path.length>512||path.includes('\\')||/[\u0000-\u001f]/.test(path)||path.split('/').some(x=>!x||x==='..'||x==='.'))
  fail('Choose an archive with distinct, relative paths.')
}

// Only these paths can leave the browser. Match the conversion worker's input
// schema. Rebuild the ZIP from the selected entries, never the original bytes.
async function prepare(members:Member[]):Promise<RobotArchive|null>{
 const heads=members.filter(m=>/(^|\/)meta\/info\.json$/.test(m.path))
 if(!heads.length)return null
 if(heads.length!==1)fail('Choose one LeRobot dataset at a time. Found multiple meta/info.json files.')
 const root=heads[0].path.slice(0,-'meta/info.json'.length)
 const seen=new Set<string>(),parts:Member[]=[],clips:Member[]=[]
 let bytes=0,cameraBytes=0
 for(const m of members){
  check(m.path)
  if(seen.has(m.path))fail('Duplicate file path in the dataset.')
  seen.add(m.path)
  if(!m.path.startsWith(root))continue
  const path=m.path.slice(root.length)
  if(telemetry.test(path)){
   bytes+=m.size
   parts.push({...m,path})
  }else if(camera.test(path)){
   cameraBytes+=m.size
   clips.push({...m,path})
  }
 }
 if(!parts.some(e=>e.path.startsWith('data/')))fail('Missing LeRobot data shards. Choose the folder containing both meta and data.')
 if(parts.length>128||bytes>12*MiB)fail('Conversion accepts up to 128 telemetry files and 12 MiB expanded. Use the private worker for larger archives.')
 const entries:Record<string,Uint8Array>=Object.create(null)
 for(const m of parts.sort((a,b)=>a.path<b.path?-1:1))entries[m.path]=await m.read()
 // A constant ZIP timestamp ensures a later reconnect produces the same bytes.
 const packed=zipSync(entries,{mtime:new Date(1980,0,1),level:6})
 if(packed.length>2_800_000)fail('Telemetry alone exceeds 2,800,000 compressed bytes. Open the Parquet files locally or use the private worker.')
 const file=new File([packed.slice().buffer],'lerobot-telemetry.zip',{type:'application/zip'})
 return {file,members:Object.keys(entries),skipped:members.length-parts.length-clips.length,
  cameras:clips.length,cameraBytes,
  async cameraFiles(){
   if(clips.length>512||cameraBytes>512*MiB||clips.some(m=>m.size>256*MiB))fail('Too many camera files to link together. Attach individual recordings in the evidence library.')
   const result:File[]=[]
   for(const m of clips){
    const [,channel,basename]=camera.exec(m.path)!
    result.push(new File([(await m.read()).slice().buffer],channel+'-'+basename,{type:'video/mp4'}))
   }
   return result
  }}
}

export async function robotFolder(files:File[]){
 return prepare(files.map(file=>({path:file.webkitRelativePath||file.name,size:file.size,
  read:async()=>new Uint8Array(await file.arrayBuffer())})))
}
export async function archiveMembers(file:File){
 if(!/\.zip$/i.test(file.name)||!file.size||file.size>512*MiB)fail('Choose a nonempty ZIP up to 512 MiB, or select the dataset folder.')
 const reader=new ZipReader(new BlobReader(file),{useWebWorkers:false,checkSignature:true})
 const members:Member[]=[]
 let count=0
 try{
  for await(const entry of reader.getEntriesGenerator()){
   if(++count>4096)fail('Select a smaller archive with at most 4,096 entries.')
   if(entry.directory)continue
   members.push({path:entry.filename,size:entry.uncompressedSize,read:()=>readMember(entry)})
  }
 }catch(e){
  if(count>4096)throw e
  fail('Unable to open this ZIP. Choose a complete archive or select the folder instead.')
 }finally{await reader.close()}
 return members
}
export async function robotArchive(file:File,members?:Member[]){
 return prepare(members??await archiveMembers(file))
}
async function readMember(entry:FileEntry){
 if(entry.encrypted||![0,8].includes(entry.compressionMethod))fail('Use unencrypted ZIP files with stored or deflated data.')
 try{
  const bytes=await entry.getData(new Uint8ArrayWriter(),{checkSignature:true,useWebWorkers:false})
  if(bytes.length!==entry.uncompressedSize)throw Error()
  return bytes
 }catch{fail('A dataset entry could not be read. Check the archive and try again.')}
}
