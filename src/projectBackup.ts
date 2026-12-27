import {storeFiles} from './storeFiles.ts'
import {z} from 'zod'
import {fromField,localLog,restoreReview,type Dataset} from './desk.ts'
import {importFolder,loadField} from './field.ts'
import {digest} from './fileDigest.ts'
import {projectBytes,projectInputs,projectLimit,projectReview} from './projects.ts'
import {trajectoryLimits} from './trajectoryAudit.ts'

const MiB=1024*1024
const indexLimit=2*MiB,reviewLimit=8*MiB
const indexFile='project.json'
const bad='This is not an intact Kinetic project backup. Choose the original ZIP from Projects.'
const changed='This backup needs a different reference dataset or label run.'
const stamp=z.string().regex(/^[0-9a-f]{64}$/)
const indexSchema=z.strictObject({
 version:z.literal('kinetic.project.v1'),
 name:z.string().trim().min(1).max(80),
 episode:z.number().int().nonnegative(),
 labels:z.boolean(),
 run:stamp.nullable(),
 source:z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('reference'),key:z.enum(['ur5','so101','d1v1']),manifest:stamp}),
  z.strictObject({kind:z.literal('folder'),manifest:stamp}),
  z.strictObject({kind:z.literal('log')})
 ]),
 files:z.array(z.strictObject({
  name:z.string().max(255).regex(/^(?:review\.json|actions\.(?:csv|jsonl)|kinetic-labels\.json|field-[a-z0-9-]+(?:\.json|-\d+-\d+\.mp4))$/),
  size:z.number().int().positive().max(64*MiB),sha256:stamp
 })).min(1).max(32003)
})
type Index=z.infer<typeof indexSchema>
export type Backup={data:Dataset,name:string,labels:boolean}
function checkIndex(input:unknown){
 if(!input||typeof input!=='object'||!('files' in input)||!Array.isArray(input.files)||input.files.length>32003)throw Error(bad)
 const parsed=indexSchema.safeParse(input)
 if(!parsed.success)throw Error(bad)
 const {files,source}=parsed.data
 if(files[0].name!=='review.json'||files[0].size>reviewLimit||
    new Set(files.map(f=>f.name)).size!==files.length)throw Error(bad)
 const inputs=files.slice(1)
 if(inputs.reduce((sum,f)=>sum+f.size,0)>projectLimit)throw Error(bad)
 if(source.kind==='reference'&&inputs.length)throw Error(bad)
 if(source.kind==='log'&&(inputs.length!==1||!inputs[0].name.startsWith('actions.')||inputs[0].size>trajectoryLimits.maxBytes))throw Error(bad)
 if(source.kind==='folder'&&(!inputs.length||inputs.some(f=>f.name.startsWith('actions.'))))throw Error(bad)
 return parsed.data
}

export async function projectBackup({data,name,labels}:Backup){
 if(projectBytes(data)>projectLimit)throw Error('The recorded files exceed the 256 MiB backup limit.')
 const field=data.field
 const source:Index['source']=field?.files?{kind:'folder',manifest:field.manifestHash!}:
  field?.key?{kind:'reference',key:field.key,manifest:field.pinnedSha256!}:{kind:'log'}
 const inputs=source.kind==='log'?[new File([data.file!],'actions.'+data.report.format)]:projectInputs(data)
 const files=[new File([projectReview(data)],'review.json'),...inputs]
 const inventory:Index['files']=[]
 for(const f of files)inventory.push({name:f.name,size:f.size,sha256:await digest(await f.arrayBuffer())})
 const index=checkIndex({version:'kinetic.project.v1',name,episode:data.report.episodes[data.episode].episodeIndex,
  labels,run:field?.annotations?.run??null,source,files:inventory})
 const header=new File([JSON.stringify(index)+'\n'],indexFile)
 if(header.size>indexLimit)throw Error('Too many files to back up together.')
 return storeFiles([header,...files])
}

async function identical(a:Blob,b:Blob){
 if(a.size!==b.size)return false
 for(let i=0;i<a.size;i+=2*MiB){
  const [x,y]=await Promise.all([a,b].map(async f=>new Uint8Array(await f.slice(i,i+2*MiB).arrayBuffer())))
  for(let j=0;j<x.length;j++)if(x[j]!==y[j])return false
 }
 return true
}

// A fixed local header, a newline-terminated JSON inventory and a 16-byte
// descriptor per file locate candidate payloads. Never trust ZIP directory
// offsets, inflate an entry, or write a path from the selected file. Recreate
// every byte from the verified inputs, including headers, CRCs and directory.
async function read(zip:Blob):Promise<Backup>{
 if(!zip.size||zip.size>projectLimit+indexLimit+reviewLimit+10*MiB)throw Error(bad)
 const start=30+indexFile.length
 const first=new Uint8Array(await zip.slice(0,start+indexLimit).arrayBuffer())
 if(first[0]!==80||first[1]!==75||first[8]!==0||first[9]!==0)throw Error(bad)
 const newline=first.indexOf(10,start)
 if(newline===-1)throw Error(bad)
 const index=checkIndex(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(first.subarray(start,newline))))
 let offset=newline+1+16
 const parts:File[]=[]
 for(const {name,size,sha256} of index.files){
  offset+=30+name.length
  if(offset+size+16>zip.size)throw Error(bad)
  const part=zip.slice(offset,offset+size)
  if(await digest(await part.arrayBuffer())!==sha256)throw Error(bad)
  parts.push(new File([part],name,{type:name.endsWith('.mp4')?'video/mp4':name.endsWith('.json')?'application/json':'text/plain'}))
  offset+=size+16
 }
 const [review,...files]=parts
 const {source,labels,name}=index
 const fresh=source.kind==='reference'?fromField(await loadField(source.key)):
  source.kind==='log'?await localLog(files[0]):fromField(await importFolder(files))
 if(source.kind==='reference'&&(source.manifest!==fresh.field?.pinnedSha256||index.run!==fresh.field?.annotations?.run))
  throw Error(changed)
 const data=restoreReview(fresh,await review.text())
 data.episode=data.report.episodes.findIndex(e=>e.episodeIndex===index.episode)
 if(data.episode<0||labels&&!data.field?.annotations||projectInputs(data).length!==files.length)throw Error(bad)
 const result={data,name,labels}
 if(!await identical(zip,await projectBackup(result)))throw Error(bad)
 return result
}

export async function inspectBackup(zip:Blob){
 try{return await read(zip)}
 catch(e){
  if(e instanceof Error&&e.message===changed)throw e
  throw Error(bad)
 }
}
