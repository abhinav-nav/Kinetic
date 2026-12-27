import {z} from 'zod'

export const MiB=1024**2,maxInput=1024*MiB,maxOutput=256*MiB,maxHeader=2*MiB
const file=z.strictObject({name:z.string().min(1).max(300),size:z.number().int().positive().max(maxInput)})
const roles=z.array(z.string().max(180).regex(/^[\w-]+$/)).min(1).max(6)
const ids=z.array(z.number().int().min(0).max(2147483647)).min(1).max(500)
 .refine(v=>v.every((n,i)=>!i||n>v[i-1]))
const request=z.strictObject({version:z.literal(1),format:z.enum(['v2.1','v3.0']),cameras:roles,
 catalog:z.literal(true).optional(),episodes:ids.optional(),files:z.array(file).min(2).max(4096)})
export type Transfer=z.infer<typeof request>
const v2Video=/^videos\/chunk-\d{3,10}\/([\w-]+(?:\.[\w-]+)*)\/episode_\d{6,10}\.mp4$/
const v3Video=/^videos\/([\w-]+(?:\.[\w-]+)*)\/chunk-\d{3,10}\/file-\d{3,10}\.mp4$/
const tables=[/^data\/chunk-\d{3,10}\/episode_\d{6,10}\.parquet$/, /^data\/chunk-\d{3,10}\/file-\d{3,10}\.parquet$/]
const index=/^meta\/episodes\/chunk-\d{3,10}\/file-\d{3,10}\.parquet$/
const bad=()=>{throw Error('Check the LeRobot index, chunk paths and selected cameras. For other layouts use the command below.')}
const tooBig=()=>{throw Error('Use up to 4,096 files and 1 GiB of input. Select fewer views or use the command below.')}

// The browser and station validate independently. Never extract an arbitrary
// archive or accept a filesystem root, free-form command or converter options.
export function checkInput(raw:unknown){
 const parsed=request.safeParse(raw)
 if(!parsed.success)return bad()
 const {files,cameras,format}=parsed.data
 const old=format==='v2.1'
 const catalog=parsed.data.catalog
 if(catalog&&(old||parsed.data.episodes))return bad()
 const names=new Set<string>(),channels=new Map<string,string>()
 let info=false,episodes=false,data=false,bytes=0
 if(new Set(cameras.map(r=>r.toLowerCase())).size!==cameras.length)return bad()
 for(const {name,size} of files){
  const key=name.toLowerCase()
  if(names.has(key))return bad()
  names.add(key)
  bytes+=size
  if(bytes>maxInput)return tooBig()
  if(catalog&&(bytes>64*MiB||name!=='meta/info.json'&&!index.test(name)))return bad()
  if(name==='meta/info.json'||name==='meta/segment_tags.json'){
   if(size>2*MiB)return bad()
   if(name==='meta/info.json')info=true
  }else if(old?name==='meta/episodes.jsonl':index.test(name)){
   if(old&&size>8*MiB)return bad()
   episodes=true
  }else if(tables[old?0:1].test(name))data=true
  else{
   const channel=(old?v2Video:v3Video).exec(name)?.[1]
   if(!channel||channel.length>180||/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(channel))return bad()
   const role=channel.split('.').at(-1)!
   if(!cameras.includes(role)||channels.has(role)&&channels.get(role)!==channel)return bad()
   channels.set(role,channel)
  }
 }
 if(!info||!episodes||!catalog&&(!data||channels.size!==cameras.length))return bad()
 return {header:parsed.data,bytes}
}

const phase=z.enum(['index','check','encode','verify'])
export type Phase=z.infer<typeof phase>
export const event=z.discriminatedUnion('type',[
 z.strictObject({type:z.literal('progress'),phase,done:z.number().int().min(0).max(4096),total:z.number().int().min(1).max(4096)}),
 z.strictObject({type:z.literal('failure'),message:z.string().min(1).max(350)}),
 z.strictObject({type:z.literal('result'),files:z.array(file).min(2).max(3001)})
])
export type Update=z.infer<typeof event>
export function checkOutput(files:Transfer['files']){
 const names=new Set<string>()
 let size=0
 for(const f of files){
  const manifest=f.name==='field-arm.json'
  if(!manifest&&!/^field-arm-\d{1,10}-[0-5]\.mp4$/.test(f.name)||!Number.isSafeInteger(f.size)||f.size<1||
    f.size>(manifest?15:64)*MiB||names.has(f.name))throw Error('Unexpected prepared file. Check the original snapshot.')
  names.add(f.name)
  size+=f.size
 }
 if(!names.has('field-arm.json')||files.length<2||files.length>3001)throw Error('The prepared folder is incomplete.')
 if(size>maxOutput)throw Error('Prepared files exceed 256 MiB. Choose fewer cameras.')
 return size
}

// Four-byte big-endian length, UTF-8 JSON, then exactly the stated file
// lengths in order. Transport chunks can split or coalesce any boundary.
export function frame(data:Transfer|Update|{type:'catalog',value:unknown}){
 const json=new TextEncoder().encode(JSON.stringify(data))
 if(json.length>maxHeader)throw Error('The transfer index is too large.')
 const result=new Uint8Array(4+json.length)
 new DataView(result.buffer).setUint32(0,json.length)
 result.set(json,4)
 return result
}
export class Packets{
 private chunk:Uint8Array=new Uint8Array()
 constructor(private read:()=>Promise<{done?:boolean,value?:Uint8Array}>){}
 async *take(length:number){
  while(length>0){
   if(!this.chunk.length){
    const part=await this.read()
    if(part.done||!part.value)throw Error('The file transfer ended early.')
    this.chunk=part.value
    continue
   }
   const n=Math.min(this.chunk.length,length)
   yield this.chunk.subarray(0,n)
   this.chunk=this.chunk.subarray(n)
   length-=n
  }
 }
 private async collect(length:number){
  const result=new Uint8Array(length)
  let n=0
  for await(const chunk of this.take(length)){result.set(chunk,n);n+=chunk.length}
  return result
 }
 async message(){
  const size=new DataView((await this.collect(4)).buffer).getUint32(0)
  if(!size||size>maxHeader)throw Error('Invalid transfer index length.')
  const raw:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await this.collect(size)))
  return {raw,length:4+size}
 }
 async end(){
  if(this.chunk.length||!(await this.read()).done)throw Error('Extra bytes after file transfer.')
 }
}
