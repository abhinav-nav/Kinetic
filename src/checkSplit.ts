import {restoreReview,reviewFile,type Dataset,type Review} from './desk.ts'
import {digest} from './fileDigest.ts'
import {exportSplit,exportWithCameras,plan,type Options} from './training.ts'

export const maxSplitBytes=128*1024*1024
const maxText=8*1024*1024
const format='Choose one original ZIP from Prepare split. Extracted, repacked and combined archives cannot be checked.'
const mismatch='The ZIP differs from this build’s export. Check the recording, label run and Kinetic version. Use the original download.'
type Entry={name:string,method:number,start:number,end:number,size:number}
const bytes=async(file:Blob,start:number,end:number)=>new Uint8Array(await file.slice(start,end).arrayBuffer())

// Scan only the writer's sequential local records. Never extract archive paths.
// These offsets locate candidates. The entire file, including directory records,
// must subsequently equal a fresh, independently generated export.
async function entries(file:Blob){
 if(!file.size||file.size>maxSplitBytes)throw Error('Select a nonempty Kinetic split ZIP up to 128 MiB.')
 const index=new Map<string,Entry>()
 const decode=new TextDecoder('utf-8',{fatal:true})
 let at=0
 while(at+30<=file.size){
  const buffer=await bytes(file,at,at+190)
  const view=new DataView(buffer.buffer)
  const magic=view.getUint32(0,true)
  if(magic===0x02014b50)break
  if(magic!==0x04034b50||view.getUint16(6,true)||view.getUint16(28,true)||index.size>=3020)throw Error(format)
  const method=view.getUint16(8,true),size=view.getUint32(22,true),len=view.getUint16(26,true)
  if((method!==0&&method!==8)||!len||len>160||30+len>buffer.length)throw Error(format)
  const name=decode.decode(buffer.subarray(30,30+len))
  if(!/^(?:(?:training|cameras)\/)?[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(name)||index.has(name))throw Error(format)
  const start=at+30+len,end=start+view.getUint32(18,true)
  if(end>file.size||method===0&&end-start!==size)throw Error(format)
  index.set(name,{name,method,start,end,size})
  at=end
 }
 if(!index.has('manifest.json')||!index.has('review.json'))throw Error(format)
 return index
}

// Inflate only bounded metadata and, for older exports, a known reader. Stream decoding
// stops at the declared length even when the archive misstates its size.
async function metadata(file:Blob,entry:Entry){
 const {start,end,size,method}=entry
 if(!size||size>maxText||end-start>maxText||method!==8)throw Error(format)
 let stream:DecompressionStream
 try{stream=new DecompressionStream('deflate-raw')}
 catch{throw Error('Use a browser with local ZIP decompression support.')}
 const input=file.slice(start,end).stream().pipeThrough(stream).getReader()
 const output=new Uint8Array(size)
 let pos=0
 try{
  for(;;){
   const {done,value}=await input.read()
   if(done)break
   if(pos+value.length>size)throw Error(format)
   output.set(value,pos);pos+=value.length
  }
  if(pos!==size)throw Error(format)
  const text=new TextDecoder('utf-8',{fatal:true}).decode(output)
  return {text,digest:await digest(output.buffer)}
 }catch{throw Error('Could not read '+entry.name+'. Use the original split ZIP.')}
 finally{await input.cancel().catch(()=>{})}
}

function settings(manifest:string){
 let m
 try{m=JSON.parse(manifest)}catch{throw Error(format)}
 const o=m?.options
 if(m?.version!=='kinetic.split.v1'||!o||typeof o.pending!=='boolean'||typeof o.trim!=='boolean'||
  o.semantic!==undefined&&typeof o.semantic!=='boolean'||
  Object.keys(o).some(k=>!['trim','pending','windows','semantic'].includes(k)))throw Error(format)
 if(o.windows!==undefined){
  if(!o.semantic||!o.windows||Object.keys(o.windows).length!==2||
   !Number.isInteger(o.windows.horizon)||o.windows.horizon<1||o.windows.horizon>64||
   !Number.isInteger(o.windows.history)||o.windows.history<1||o.windows.history>8)throw Error(format)
 }
 if(m.media&&!o.windows)throw Error(format)
 return {options:o as Options,media:!!m.media}
}

export type SplitProof={sha256:string,manifestSha256:string,reviewSha256:string,bytes:number,
 files:number,clips:number,options:Options,checks:Dataset['checks'],labelled:boolean}
export type CheckSource=Pick<Dataset,'field'|'report'|'name'>
export async function checkSplit(source:CheckSource,file:Blob,reader:string,forecast:string,
 progress:(value:string)=>void=()=>{}):Promise<SplitProof>{
 if(!source.field||source.report.synthetic)throw Error('Open the matching recorded dataset first.')
 progress('Reading split settings…')
 const index=await entries(file)
 const manifest=await metadata(file,index.get('manifest.json')!)
 const {options,media}=settings(manifest.text)
 const review=await metadata(file,index.get('review.json')!)
 // Earlier exports used the pre-camera-history Python reader. Recognize only
 // its exact bytes, never execute them, and still reproduce the entire ZIP.
 const script=index.get('read_training.py')
 if(script?.size===40330&&script.end-script.start<=40330){
  const prior=await metadata(file,script)
  if(prior.digest==='7bd396869b09a2f070a95909dccb0c0d882a3f82b057a7ef2a848b67d8886757')reader=prior.text
 }
 const field=source.field
 let prior:Dataset
 try{
  // An old motion-only review can predate the attachment of labels.
  const beforeLabels=!options.semantic&&JSON.parse(review.text)?.semanticRun===undefined
  prior=restoreReview({...source,field:beforeLabels?{...field,annotations:undefined}:field,checks:{},episode:0},review.text)
 }catch{throw Error('The stored review does not match this recording or label run. Open the original project and check the ZIP again.')}
 progress('Rebuilding the original split…')
 const cameras=new Map<string,File>()
 for(const entry of index.values()){
  if(!entry.name.startsWith('cameras/'))continue
  if(!media||entry.method!==0)throw Error(mismatch)
  const name=entry.name.slice(8)
  cameras.set(name,new File([file.slice(entry.start,entry.end)],name))
 }
 // The exporter checks each stored clip against the trusted open project's
 // per-camera SHA-256. No local recording blobs or network access are needed.
 const expected=media?await exportWithCameras({...prior,field:{...prior.field!,files:cameras}},options,reader,forecast,new AbortController().signal,
  (n,total)=>progress(n===total?'Rebuilding camera ZIP…':'Checking cameras · '+n+' / '+total)):
  exportSplit(prior,options,reader,forecast)
 if(file.size!==expected.byteLength)throw Error(mismatch)
 progress('Comparing every byte…')
 for(let at=0;at<file.size;at+=1024*1024){
  const actual=await bytes(file,at,at+1024*1024)
  if(actual.length!==Math.min(1024*1024,file.size-at))throw Error(mismatch)
  for(let i=0;i<actual.length;i++)if(actual[i]!==expected[at+i])throw Error(mismatch)
 }
 const hash=await digest(expected.buffer as ArrayBuffer)
 return {sha256:hash,manifestSha256:manifest.digest,reviewSha256:review.digest,bytes:file.size,
  files:index.size,clips:cameras.size,options,checks:prior.checks,labelled:!!prior.field?.annotations}
}

type Plan=ReturnType<typeof plan>
type Part=Plan['items'][number]
const status=(row:Part)=>{
 if(row.blockedBy)return 'Held by episode '+row.blockedBy.episode
 if(row.decision==='flag')return 'Flagged'
 if(row.decision==='exclude')return 'Excluded'
 if(row.accepted)return 'Confirmed'
 if(row.decision==='keep')return row.accepted===false?'Motion only':'Kept'
 return row.rows?'Draft':'Pending'
}
function totals(p:Plan){
 const train=p.items.reduce((n,r)=>n+(r.split==='train'?r.rows:0),0)
 return {train,validation:p.rows-train,rows:p.rows,pending:p.pending}
}
function same(a:Review|undefined,b:Review|undefined){
 return a?.decision===b?.decision&&a?.accepted===b?.accepted&&(a?.note?.trim()??'')===(b?.note?.trim()??'')&&
  JSON.stringify(a?.flag)===JSON.stringify(b?.flag)
}

export function splitImpact(data:Dataset,proof:SplitProof){
 const old=plan({...data,checks:proof.checks},proof.options)
 const current=plan(data,proof.options)
 const rows=current.items.map((now,n)=>{
  const was=old.items[n],id=now.episode
  const added=now.rows&&!was.rows,removed=was.rows&&!now.rows
  const lost=was.rows&&now.rows&&was.decision==='keep'&&now.decision==='pending'
  const gained=was.rows&&now.rows&&was.decision==='pending'&&now.decision==='keep'
  const kind=removed?'withdraw':lost?'downgrade':added?'add':gained?'approve':'review'
  const changed=!!(removed||added||lost||gained||status(was)!==status(now)||
    !same(proof.checks[id],data.checks[id]))
  return {n,episode:id,changed,kind,previous:status(was),current:status(now),rows:was.rows||now.rows,
   split:was.rows?was.split:now.split,blockedBy:now.blockedBy} as const
 }).filter(x=>x.changed)
 const types=['withdraw','downgrade','add','approve','review']
 rows.sort((a,b)=>types.indexOf(a.kind)-types.indexOf(b.kind)||a.n-b.n)
 const total=(key:string)=>rows.reduce((n,r)=>n+(r.kind===key?r.rows:0),0)
 const summary={withdraw:total('withdraw'),add:total('add'),downgrade:total('downgrade'),approve:total('approve')}
 return {before:totals(old),after:totals(current),summary,rows,runAdded:!proof.labelled&&!!data.field?.annotations}
}

export async function checkReceipt(data:Dataset,proof:SplitProof){
 const {sha256,manifestSha256,reviewSha256,files,bytes,clips,options}=proof
 const now=JSON.stringify(reviewFile(data),null,2)
 const currentReviewSha256=await digest(new TextEncoder().encode(now).buffer)
 const {rows,...summary}=splitImpact(data,proof)
 return {version:'kinetic.split-check.v1',archive:{sha256,manifestSha256,reviewSha256,files,bytes,clips,options},
  currentReviewSha256,...summary,changes:rows.map(({n,changed,...change})=>change)}
}
