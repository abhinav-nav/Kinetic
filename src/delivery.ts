import {Zip,ZipDeflate} from 'fflate'
import {pack} from './archive.ts'
import {compareReports,createQAReport,deliveryReport,type QAReport} from './qa.ts'
import {qaHtml} from './qaHtml.ts'
import {readTake} from './storage.ts'

export type DeliveryScope='accepted'|'all'
export type DeliveryProgress={stage:'packing'|'checking'|'finishing',done:number,total:number,bytes:number}
export type Destination={
 write:(chunk:Uint8Array)=>Promise<void>,
 close:()=>Promise<Blob|undefined>,
 abort:()=>Promise<void>
}
const MiB=1024*1024
export const memoryLimit=128*MiB
export function memoryDestination(limit=memoryLimit):Destination{
 let bytes=0,parts:BlobPart[]=[]
 return {
  async write(chunk){
   bytes+=chunk.length
   if(bytes>limit)throw Error('Download buffer full. Select a smaller batch or use direct disk saving.')
   parts.push(Uint8Array.from(chunk))
  },
  async close(){const file=new Blob(parts,{type:'application/zip'});parts=[];return file},
  async abort(){parts=[]}
 }
}
export async function fileDestination(handle:FileSystemFileHandle):Promise<Destination>{
 if((await handle.getFile()).size)throw Error('Choose a new filename. The existing file was left unchanged.')
 const stream=await handle.createWritable()
 return {
  async write(chunk){await stream.write(Uint8Array.from(chunk))},
  async close(){await stream.close();return undefined},
  async abort(){await stream.abort()}
 }
}

const encoder=new TextEncoder()
const chunkSize=256*1024
function readme(report:QAReport,source:string,scope:DeliveryScope){
 return [
  'Kinetic · Local evidence delivery',
  '',
  scope==='accepted'?'Accepted camera and uploaded recordings only.':'Full review selection, including non-accepted and simulated records when present.',
  report.rows.length+' evidence bundles. The archive is unencrypted.',
  'Keep the images, instructions and reviewer notes private. No raw microphone recording is included.',
  '',
  'review.qa.html is a readable summary. review.qa.json is its machine-readable companion.',
  'The evidence folder contains one JSON bundle per included take ID.',
  scope==='accepted'?'The receipt covers only the accepted subset. Other batch positions and retry parents may be absent by design.':'Review status is preserved. A pending or simulated take is never released by this export.',
  '',
  'From the Kinetic checkout with dependencies installed, run',
  'npm run --silent verify:qa -- /path/to/review.qa.json /path/to/evidence'+(scope==='accepted'?' --accepted':''),
  '',
  'Included report SHA-256  '+report.sha256,
  'Source snapshot SHA-256  '+source,
  'These checksums allow comparison against a separately retained copy. They are not signatures.',
  ''
 ].join('\n')
}

// A single writer consumes the stream in order. A destination must not make
// output available until close. Any failure aborts the entire delivery.
export async function writeDelivery(source:QAReport,scope:DeliveryScope,destination:Destination,
 signal:AbortSignal,progress?:(p:DeliveryProgress)=>void){
 let fault:Error|null=null,ended=false,bytes=0,done=0
 const queue:Uint8Array[]=[]
 const archive=new Zip((error,data,final)=>{
  if(error){fault=error;return}
  if(data?.length)queue.push(data)
  if(final)ended=true
 })
 async function drain(){
  if(fault)throw fault
  for(const chunk of queue){
   signal.throwIfAborted()
   bytes+=chunk.length
   if(bytes>=2**31)throw Error('ZIP exceeds the 2 GiB limit. Export smaller batches.')
   await destination.write(chunk)
  }
  queue.length=0
 }
 async function add(name:string,text:string){
  signal.throwIfAborted()
  const data=encoder.encode(text)
  if(name.endsWith('.kinetic.json')&&data.length>32*MiB)throw Error('A bundle exceeds the 32 MiB import limit.')
  const entry=new ZipDeflate(name,{level:1})
  // Identical snapshots use stable ZIP timestamps. Actual times are in the receipt.
  entry.mtime=new Date(2000,0,1)
  archive.add(entry)
  for(let start=0;start<data.length;start+=chunkSize){
   signal.throwIfAborted()
   const stop=Math.min(data.length,start+chunkSize)
   entry.push(data.subarray(start,stop),stop===data.length)
   await drain()
   if(stop<data.length&&stop%(4*chunkSize)===0)await new Promise<void>(resolve=>setTimeout(resolve,0))
  }
 }
 try{
  signal.throwIfAborted()
  if(scope!=='accepted'&&scope!=='all')throw Error('Choose an evidence scope.')
  const snapshot=await deliveryReport(source,scope)
  const total=snapshot.rows.length
  if(total>60000)throw Error('Too many ZIP entries. Choose a smaller batch.')
  progress?.({stage:'packing',done,total,bytes})
  for(const row of snapshot.rows){
   signal.throwIfAborted()
   const take=await readTake(row.id)
   const encoded=await pack(take,row.evidenceSha256)
   await add('evidence/'+row.id+'.kinetic.json',encoded)
   progress?.({stage:'packing',done:++done,total,bytes})
  }
  await add('review.qa.json',JSON.stringify(snapshot))
  await add('review.qa.html',qaHtml(snapshot,scope))
  await add('README.txt',readme(snapshot,source.sha256,scope))
  progress?.({stage:'checking',done,total,bytes})
  // Re-read the original selection, including any omitted non-accepted rows.
  // A concurrent review, delete or import invalidates the source snapshot.
  const current=await createQAReport(source.batchId,signal)
  const diff=compareReports(source,current)
  if(diff.changed.length||diff.missing.length||diff.added.length)throw Error('The selection changed during export. Rebuild the report and try again.')
  signal.throwIfAborted()
  archive.end();await drain()
  if(!ended)throw Error('Incomplete ZIP stream.')
  signal.throwIfAborted()
  progress?.({stage:'finishing',done,total,bytes})
  const blob=await destination.close()
  return {bytes,blob,count:total,sha256:snapshot.sha256}
 }catch(error){
  archive.terminate()
  try{await destination.abort()}catch{/* The underlying stream may already have failed. */}
  throw error
 }
}
