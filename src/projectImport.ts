import Papa from 'papaparse'
import {unzipSync,strFromU8} from 'fflate'
import {parquetMetadata,parquetReadObjects} from 'hyparquet'
import {digest} from './fileDigest.ts'
import {encode} from './operatorClient.ts'
import {checkProjectSize,maxProjectRows,sha,splitOf,type Dataset,type Episode,type Mapping,type Project,type Reference,type Source} from './studioProject.ts'
import type {Pack} from './field.ts'
import ur5 from '../studio/reference/decisions.json'

type Row=Record<string,string>
// Keep file locations for mapping errors without adding them to the schema or exports.
const locations=new WeakMap<Row,string>()
const locationOf=(row:Row,i:number)=>locations.get(row)??'Row '+(i+2)
type Meta={id:number,group:string,task:string,split:'train'|'validation',first?:number,frames?:number}
export type Table={rows:Row[],source:Source,mapping:Mapping,fps:number,meta?:Map<number,Meta>,pack?:Pack,fileSplit?:string}
// Channel names, units and other feature edits do not change recording membership.
export function partitionKey(source:string,mapping:Mapping){
 const columns=mapping.filter(m=>m.role==='episode'||m.role==='group'||m.role==='split')
 return JSON.stringify([source,columns.map(m=>[m.field,m.role])])
}
export function validationGroups(data:Dataset){
 return [...new Set(data.episodes.filter(e=>e.split==='validation').map(e=>e.group))]
}
const vector=/^(?:action|state|observation\.state|joint|cmd|target|position|control)(?:[._\[]|\d|$)/i
const code=(key:string):Mapping[number]['role']=>{
 if(/^(?:episode(?:_index|_id)?|run(?:_id)?|demo_id|trajectory_id)$/i.test(key))return 'episode'
 if(/^(frame(_index|_id)?|step)$/i.test(key))return 'frame'
 if(/^(time|timestamp|t)(?:_s|_ms|_us|_ns)?$/i.test(key))return 'time'
 if(/^(group|recording(_id)?|session_id|source)$/i.test(key))return 'group'
 if(/^(task|instruction|label)$/i.test(key))return 'task'
 if(/^(fps|split)$/i.test(key))return key.toLowerCase() as 'fps'|'split'
 if(vector.test(key))return /^(?:action|cmd|control|target)/i.test(key)?'action':'state'
 return 'skip'
}
function defaultMap(row:Row){
 return Object.keys(row).map(field=>{
  const role=code(field),unit=field.match(/_(rad|deg|mm|m|ms|us|ns|s)$/i)?.[1].toLowerCase()
  return {field,role,name:field,unit:unit??(role==='time'?'s':role==='state'||role==='action'?'native':'')}
 })
}
function invalid(msg:string):never{throw Error(msg)}
function validateFields(keys:string[]){
 if(!keys.length||keys.length>256||new Set(keys).size!==keys.length||keys.some(k=>!k||k.length>256||['__proto__','prototype','constructor'].includes(k)))
  invalid('Use 1–256 distinct, nonempty column names.')
}
function flat(input:unknown){
 const row:Row=Object.create(null)
 function add(k:string,v:unknown){
  if(Array.isArray(v)||ArrayBuffer.isView(v)){
   const a=Array.from(v as ArrayLike<unknown>)
   if(a.length>128)invalid('Use up to 128 values per vector. Use a private worker for wider data or images.')
   a.forEach((num,j)=>add(k+'.'+j,num))
  }else if(v&&typeof v==='object'){
   for(const [n,x] of Object.entries(v))add(k+'.'+n,x)
  }else{
   if(k in row)invalid('Duplicate flattened column '+k)
   row[k]=v==null?'':String(v)
  }
 }
 if(!input||typeof input!=='object'||Array.isArray(input))invalid('Expected one object per line.')
 for(const [key,v] of Object.entries(input))add(key,v)
 return row
}
function jsonRow(line:string){
 // JSON.parse silently keeps the last occurrence of a repeated key. In valid
 // JSON each colon outside a string must correspond to one surviving member.
 let members=0
 const value=JSON.parse(line,(_key:string,v:unknown,context?:{source?:string})=>{
  if(v&&typeof v==='object'&&!Array.isArray(v))members+=Object.keys(v).length
  if(typeof v==='number'){
   if(!Number.isFinite(v))invalid('Use finite numeric values.')
   // Keep 64-bit recording identifiers distinct until the user maps the columns.
   if(Math.abs(v)>Number.MAX_SAFE_INTEGER){
    if(!context?.source)invalid('Quote large integers such as IDs and nanosecond timestamps to preserve them in this browser.')
    return context.source
   }
  }
  return v
 })
 let quoted=false
 for(let i=0;i<line.length;i++){
  if(quoted&&line[i]==='\\')i++
  else if(line[i]==='"')quoted=!quoted
  else if(!quoted&&line[i]===':')members--
 }
 if(members!==0)invalid('Duplicate JSON key. Keep each field once per object.')
 return flat(value)
}
export function csv(text:string){
 const r=Papa.parse<string[]>(text.trim(),{skipEmptyLines:'greedy',preview:maxProjectRows+2})
 if(r.errors.length)invalid('Check CSV quotes and delimiters at row '+((r.errors[0].row??0)+1)+'.')
 const fields=r.data.shift()?.map(k=>k.trim())??[]
 validateFields(fields)
 return r.data.map((line,i)=>{
  if(line.length!==fields.length)invalid('CSV row '+(i+2)+' has a different number of columns.')
  return Object.fromEntries(fields.map((k,j)=>[k,line[j].trim()])) as Row
 })
}
// Interleaved rows and camera resets make cross-episode deltas meaningless.
// Use each episode's full span for rounded clocks, but avoid averaging away a
// dropped frame in a short recording. The lower median preserves a real step.
export function estimatedHz(rows:Row[],mapping:Mapping){
 const episode=mapping.find(m=>m.role==='episode'),time=mapping.find(m=>m.role==='time')
 if(!episode||!time)return
 const clocks=new Map<string,number[]>(),scale=factor(time.unit)
 for(const row of rows){
  const key=row[episode.field].trim()
  if(!clocks.has(key))clocks.set(key,[])
  clocks.get(key)!.push(+row[time.field]*scale)
 }
 const middle=(values:number[])=>values.sort((a,b)=>a-b)[Math.floor((values.length-1)/2)]
 const periods:number[]=[]
 for(const times of clocks.values()){
  if(times.length<2)continue
  const steps=times.slice(1).map((t,i)=>t-times[i])
  const typical=middle(steps)
  if(!(typical>0))continue
  const mean=(times.at(-1)!-times[0])/steps.length
  periods.push(steps.some(dt=>Math.abs(dt/typical-1)>.5)?typical:mean)
 }
 if(!periods.length)return
 const hz=1/middle(periods)
 // Match the private worker's integer tolerance before converting seconds to frames.
 const rounded=Math.abs(hz-Math.round(hz))<.001?Math.round(hz):Number(hz.toFixed(3))
 if(rounded>=.1&&rounded<=2000)return rounded
}
function prepare(rows:Row[],source:Source,fps?:number,meta?:Meta[],names?:{states:string[],actions:string[]}):Table{
 if(!rows.length)invalid('Include at least one telemetry row.')
 checkProjectSize(rows.length,0)
 const keys=Object.keys(rows[0])
 validateFields(keys)
 for(const [i,r] of rows.entries()){
  const missing=keys.find(k=>!Object.hasOwn(r,k))
  if(missing!==undefined||Object.keys(r).length!==keys.length){
   const field=missing===undefined?'unexpected '+Object.keys(r).find(k=>!Object.hasOwn(rows[0],k)):'missing '+missing
   invalid(locationOf(r,i)+' · '+field+'. Use the same vector dimensions and columns in every row.')
  }
 }
 const mapping=defaultMap(rows[0])
 const field=(role:string)=>mapping.find(m=>m.role===role)
 const rate=field('fps')
 if(!fps&&rate)fps=+rows[0][rate.field]
 if(!fps)fps=estimatedHz(rows,mapping)
 if(names)for(const role of ['state','action'] as const){
  mapping.filter(m=>m.role===role).forEach((m,i)=>{m.name=names[role==='state'?'states':'actions'][i]??m.name})
 }
 return {rows,source,mapping,fps:fps&&fps>=.1&&fps<=2000?fps:30,meta:meta&&new Map(meta.map(m=>[m.id,m]))}
}
export async function loadExample(type:Reference){
 const res=await fetch('/assets/field-'+type+'.json')
 if(!res.ok)invalid('Unable to load this recording. Try again.')
 const pack:Pack=await res.json()
 const source:Source={kind:type,label:'hf:'+pack.repo+'@'+pack.revision,digest:await sha(pack.csv)}
 // SO-101 seed-42 partition from the private worker, sorted source groups.
 const soValidation=[5,6,7,9,13,24,27,31,33,44]
 const meta=pack.episodes.map((e,i):Meta=>({id:e.id,task:e.task,frames:e.frames,
  group:type==='ur5'?ur5.episodes[i].group:String(e.id),
  split:(type==='ur5'?ur5.split.validation.includes(e.id):soValidation.includes(e.id))?'validation':'train'}))
 const t=prepare(csv(pack.csv),source,pack.fps,meta,pack)
 if(type==='ur5')for(const m of t.mapping){
  if(m.role==='state'||m.role==='action')m.unit=/gripper/.test(m.name)?'binary':/^(robot_|target_)[xyz]$/.test(m.name)?'m':'rad'
 }
 return {...t,pack}
}
const factor=(u:string)=>u==='ms'?.001:u==='us'?1e-6:u==='ns'?1e-9:1
function finite(row:Row,field:string,index:number){
 const text=row[field]
 if(!text?.trim()||!Number.isFinite(+text)||Math.abs(+text)>1e20)invalid(locationOf(row,index)+' · check missing or invalid '+field+'.')
 return +text
}
export function normalize(t:Table,mapping:Mapping,fps:number,validation?:string[]):Dataset{
 if(!Number.isFinite(fps)||fps<.1||fps>2000)invalid('Enter a rate between 0.1 and 2,000 Hz.')
 const fields=(role:string)=>mapping.filter(m=>m.role===role)
 const single=(r:string)=>{
  if(fields(r).length>1)invalid('Use one '+r+' column.')
  return fields(r)[0]?.field
 }
 const eid=single('episode'),frame=single('frame'),time=single('time'),group=single('group'),split=single('split')??t.fileSplit,task=single('task'),rate=single('fps')
 if(t.fileSplit&&split!==t.fileSplit)invalid('The training and validation files already define the split.')
 if(!eid)invalid('Assign an episode column. Each independent demonstration needs a distinct ID.')
 const states=fields('state'),actions=fields('action')
 for(const [kind,list] of [['state',states],['action',actions]] as const){
  if(!list.length||list.length>32)invalid('Map 1–32 '+kind+' columns before training.')
  if(new Set(list.map(m=>m.name)).size!==list.length||list.some(m=>!m.name.trim()||!m.unit.trim()))invalid('Name each '+kind+' channel once and declare its units.')
  for(const m of list){
   const unit=m.field.match(/_(rad|deg|mm|m)$/)?.[1]
   if(unit&&unit!==m.unit)invalid(m.field+' specifies '+unit+'. Convert the source values before changing units.')
  }
 }
 checkProjectSize(t.rows.length,states.length+actions.length)
 const units=fields('time')[0]?.unit??'s'
 if(!['s','ms','us','ns'].includes(units))invalid('Use s, ms, us or ns for timestamps.')
 const eps=new Map<string,Episode>(),last=new Map<string,number>(),groups=new Map<string,string>()
 const ids=new Set<number>()
 for(const r of t.rows)if(/^(0|[1-9]\d*)$/.test(r[eid])&&+r[eid]<=2147483647)ids.add(+r[eid])
 let next=0
 t.rows.forEach((r,i)=>{
  const label=r[eid].trim()
  if(!label||label.length>128)invalid(locationOf(r,i)+' · use a nonempty episode ID up to 128 characters.')
  const m=t.meta?.get(+label)
  if(t.meta&&!m)invalid('Unknown episode in metadata. Check the episode column.')
  const g=m?.group??(group?r[group].trim():label)
  const job=m?.task??(task?r[task]:'')
  if(!g||g.length>512||job.length>1200)invalid('Supply a recording group and keep the task within 1,200 characters.')
  let tag=m?.split??(split?r[split]:'')
  if(tag==='val')tag='validation'
  if(split&&m&&r[split]!==tag&&!(r[split]==='val'&&tag==='validation'))invalid('Partition conflicts with the supplied recording index.')
  if(tag!==''&&tag!=='train'&&tag!=='validation')invalid('Split values must be train or validation.')
  if(groups.has(g)&&groups.get(g)!==tag)invalid('Keep all episodes from source '+g+' on the same side of the split.')
  groups.set(g,tag)
  if(!eps.has(label)){
   while(ids.has(next))next++
   const id=String(+label)===label&&ids.has(+label)?+label:next++
   eps.set(label,{id,label,group:g,task:job,split:tag==='validation'?'validation':'train',state:[],action:[],times:[]})
   if(eps.size>500)invalid('Use a private worker for more than 500 episodes.')
  }
  const e=eps.get(label)!
  if(e.group!==g||e.task!==job)invalid('Group or task changes within episode '+label+'. Split it into distinct episode IDs.')
  if(rate&&Math.abs(finite(r,rate,i)-fps)>.001)invalid('Mixed sample rates. Resample to '+fps+' Hz.')
  const f=frame?finite(r,frame,i):e.times.length
  if(!Number.isSafeInteger(f)||f<0||last.has(label)&&f!==last.get(label)!+1||!last.has(label)&&m?.first!==undefined&&m.first!==f)
   invalid('Episode '+label+' · duplicate, unordered or missing frame '+f+'. Supply consecutive frame numbers.')
  last.set(label,f)
  const now=time?finite(r,time,i)*factor(units):f/fps
  if(e.times.length&&Math.abs((now-e.times.at(-1)!)*fps-1)>.5)invalid('Episode '+label+' · timestamp gap at frame '+f+'. Check time units, FPS and missing samples.')
  e.times.push(now)
  for(const [list,rows] of [[states,e.state],[actions,e.action]] as const)rows.push(list.map(x=>finite(r,x.field,i)))
 })
 const episodes=[...eps.values()].sort((a,b)=>a.id-b.id)
 if(t.meta&&(episodes.length!==t.meta.size||episodes.some(e=>{const n=t.meta?.get(e.id)?.frames;return n!==undefined&&n!==e.state.length})))
  invalid('Episode lengths differ from the index. Include every retained row.')
 if([...groups.values()].every(v=>!v)){
  const sorted=[...groups.keys()].sort()
  const held=new Set(validation??(groups.size<2?[]:sorted.slice(-Math.max(1,Math.round(groups.size*.2)))))
  for(const e of episodes)e.split=held.has(e.group)?'validation':'train'
 }else if([...groups.values()].some(v=>!v))invalid('Complete all split assignments or leave them blank.')
 return {source:t.source.digest,fps,units:[...states,...actions].map(m=>m.unit),states:states.map(m=>m.name),actions:actions.map(m=>m.name),episodes}
}
// A sequence can pass every individual gap check yet run on a different clock.
// Keep existing snapshots readable. Check new mappings here and fits in portable.py.
export function checkCadence(data:Dataset){
 for(const e of data.episodes){
  const steps=e.times.length-1,span=e.times[steps]-e.times[0]
  if(Math.abs(span*data.fps-steps)>Math.max(1,steps*.05))
   invalid('Episode '+e.label+' averages '+Number((steps/span).toFixed(3))+' Hz. Check the '+data.fps+' Hz sample rate and time units, or resample all recordings at one rate.')
 }
 return data
}
export async function attach(p:Project,t:Table,map:Mapping,fps:number,reconnect=false,validation?:string[]){
 const data=normalize(t,map,fps,validation)
 if(!reconnect)checkCadence(data)
 const snapshot=await sha(JSON.stringify(data))
 if(reconnect&&(snapshot!==p.snapshot||t.source.digest!==p.source.digest||JSON.stringify(p.split)!==JSON.stringify(splitOf(data))))
  invalid('Different data or split. Reconnect the original files or explicitly start a new dataset version.')
 const clean={...p,mapping:map,profile:{...p.profile,fps},snapshot,source:t.source,split:splitOf(data)}
 const project=reconnect?clean:{...clean,assets:[],decisions:[]}
 return {data,project}
}

export const cap=32*1024*1024
const paths=(f:File)=>f.webkitRelativePath||f.name
export function splitFiles(files:File[]){
 const robot=files.some(f=>/(^|\/)meta\/info\.json$/i.test(paths(f)))
 return {robot,tables:files.filter(f=>robot?/(^|\/)(data|meta)\/.*\.(parquet|json|jsonl)$/i.test(paths(f)):
  /(?:\.(csv|jsonl|parquet|zip)|^manifest\.json)$/i.test(f.name)),
  media:files.filter(f=>/\.(mp4|webm|mov|wav|mp3|m4a|ogg|pdf|txt|png|jpe?g)$/i.test(f.name))}
}
export function unpack(buf:ArrayBuffer,localSplit=false){
 // Kinetic exports also contain review.json and may include executable *examples*.
 // Read only the partition tables and manifest, never any bundled code.
 let manifest=false
 if(localSplit)unzipSync(new Uint8Array(buf),{filter:f=>{if(f.name==='manifest.json')manifest=true;return false}})
 let size=0,count=0
 const seen=new Set<string>()
 const result=unzipSync(new Uint8Array(buf),{filter:entry=>{
  if(entry.name.endsWith('/')||manifest&&!['manifest.json','train.csv','validation.csv'].includes(entry.name))return false
  if(!/\.(?:csv|parquet|json|jsonl)$/i.test(entry.name)||entry.name.includes('..')||entry.name.startsWith('/')||seen.has(entry.name))invalid('Use one telemetry archive with unique relative paths. Attach media separately.')
  seen.add(entry.name)
  size+=entry.originalSize
  if(size>cap||++count>512)invalid('Use a private worker for archives over 32 MiB expanded or 512 files.')
  return true
 }})
 return Object.entries(result).map(([name,bytes])=>new File([bytes.slice().buffer],name))
}
function filePartition(file:File){
 const name=paths(file).match(/(?:^|\/)(train|validation|val)\.(?:csv|jsonl|parquet)$/i)?.[1]?.toLowerCase()
 return name==='val'?'validation':name
}
async function readRows(file:File,previous:number,name:string):Promise<Row[]>{
 function locate(row:Row,where:string){
  locations.set(row,name+' · '+where)
  return row
 }
 if(/\.csv$/i.test(file.name))return csv(await file.text()).map((r,i)=>locate(r,'CSV row '+(i+2)))
 if(/\.jsonl$/i.test(file.name)){
  const part:Row[]=[]
  const lines=(await file.text()).split(/\r?\n/)
  for(const [i,line] of lines.entries()){
   if(!line.trim())continue
   checkProjectSize(previous+part.length+1,0)
   const where='JSONL line '+(i+1)
   try{part.push(locate(jsonRow(line),where))}catch(e){
    // Native parser errors may quote parts of the input. Keep values private.
    const problem=e instanceof SyntaxError?'Check JSON syntax and use one complete object per line.':
     e instanceof RangeError?'Reduce the nesting depth.':e instanceof Error?e.message:'Check the vector fields.'
    invalid(where+' · '+problem)
   }
  }
  return part
 }
 if(/\.parquet$/i.test(file.name)){
  const fileBuffer=await file.arrayBuffer(),metadata=parquetMetadata(fileBuffer)
  checkProjectSize(Number(metadata.num_rows)+previous,0)
  if(metadata.row_groups.reduce((n,g)=>n+Number(g.total_byte_size),0)>cap||metadata.row_groups.some(g=>g.columns.some(c=>c.file_path)))invalid('Choose smaller, self-contained Parquet shards.')
  return (await parquetReadObjects({file:fileBuffer,metadata})).map((value,i)=>{
   const where='Parquet row '+(i+1)
   try{return locate(flat(value),where)}catch(e){invalid(where+' · '+(e instanceof Error?e.message:'Check the vector fields.'))}
  })
 }
 invalid('Unsupported telemetry file. Use CSV, JSONL or Parquet.')
}
export async function indexedFiles(files:File[]){
 // Fingerprints include the original folder layout, never ZIP wrapper paths.
 const size=files.reduce((n,f)=>n+f.size,0)
 if(!files.length||size>cap||files.length>512)invalid('Choose up to 512 files totaling 32 MiB, or use the private worker.')
 const sorted=files.slice().sort((a,b)=>paths(a)<paths(b)?-1:1)
 const hashes=await Promise.all(sorted.map(async f=>[paths(f),await digest(await f.arrayBuffer())]))
 return {sorted,digest:await sha(JSON.stringify(hashes))}
}
export async function local(files:File[]):Promise<Table>{
 const {sorted,digest:sourceHash}=await indexedFiles(files)
 const source:Source={kind:'local',label:(files.length===1?files[0].name:files.length+' telemetry files').slice(0,256),digest:sourceHash}
 let batch=sorted
 if(files.some(f=>/\.zip$/i.test(f.name))){
  if(files.length!==1)invalid('Choose one archive at a time.')
  batch=unpack(await files[0].arrayBuffer(),true)
 }
 if(splitFiles(batch).robot)invalid('This is a LeRobot dataset. Select the LeRobot route to apply its episode index.')
 const manifests=batch.filter(f=>/(^|\/)manifest\.json$/i.test(f.name))
 let meta:Meta[]|undefined,fps:number|undefined,names:{states:string[],actions:string[]}|undefined
 if(manifests.length){
  const base=paths(manifests[0]).slice(0,-'manifest.json'.length)
  batch=batch.filter(f=>['train.csv','validation.csv','manifest.json'].some(n=>paths(f)===base+n))
  const m=JSON.parse(await manifests[0].text())
  if(manifests.length!==1||m.version!=='kinetic.split.v1'||!Array.isArray(m.items))invalid('Choose one kinetic.split.v1 archive.')
  meta=[]
  const ids=new Set<number>()
  for(const e of m.items){
   if(ids.has(e.episode)||!Number.isSafeInteger(e.episode))invalid('Invalid episode ID in split.')
   ids.add(e.episode)
   if(e.split==='omit'&&!e.rows)continue
   if(!['train','validation'].includes(e.split)||e.blockedBy||e.status==='hold'||['flag','exclude'].includes(e.decision)||e.endExclusive-e.first!==e.rows)invalid('The split contains a withheld episode or an inconsistent interval.')
   meta.push({id:e.episode,first:e.first,frames:e.rows,group:String(e.group??e.recording_id??e.source??e.episode),task:e.task??'',split:e.split})
  }
  if(m.rows!==meta.reduce((n,e)=>n+e.frames!,0))invalid('Split row count mismatch.')
  for(const key of ['train','validation'])if(m[key]!=null&&m[key]!==meta.filter(e=>e.split===key).length)invalid('Partition count mismatch.')
  const draft=m.draft||m.items.some((e:{split:string,decision?:string})=>e.split!=='omit'&&e.decision==='pending')
  source.label=((draft?'Draft split with unreviewed episodes':'Kinetic split')+' · Original task labels · '+source.label).slice(0,256)
  fps=m.fps;names=m
 }
 const partitions=new Set(batch.map(filePartition))
 const paired=!meta&&partitions.has('train')&&partitions.has('validation')
 const rows:Row[]=[]
 for(const file of batch){
  if(/(?:^|\/)manifest\.json$/i.test(file.name))continue
  const name=paths(file).slice(-160)
  let part:Row[]
  try{
   if(!file.size)invalid('This file is empty. Choose a complete file or remove it from the selection.')
   part=await readRows(file,rows.length,name)
   if(!meta&&!part.length)invalid('No telemetry rows. Choose a complete file or remove it from the selection.')
  }catch(e){invalid(name+' · '+(e instanceof Error?e.message:'Unable to read this file.'))}
  const split=filePartition(file)
  if(meta&&!split)invalid('Use train.csv and validation.csv from this split.')
  if(split&&(meta||paired||batch.length>1&&/\.csv$/i.test(file.name)))for(const r of part){
   const key=Object.keys(r).find(k=>k.toLowerCase()==='split')??'split'
   if(r[key]&&r[key]!==split&&!(r[key]==='val'&&split==='validation'))invalid(name+' · Partition conflicts with file name.')
   r[key]=split
  }
  checkProjectSize(part.length+rows.length,0)
  for(const row of part)rows.push(row)
 }
 const table=prepare(rows,source,fps,meta,names)
 if(paired)table.fileSplit=table.mapping.find(m=>m.role==='split')?.field
 return table
}
export async function inspect(input:string|File){
 if(typeof input!=='string'){
  if(input.size>2800000)invalid('LeRobot ZIP exceeds 2,800,000 bytes. Use a private worker.')
  const parts=unpack(await input.arrayBuffer())
  if(!splitFiles(parts).robot||parts.some(f=>!/(^|\/)(meta\/.*\.(json|jsonl|parquet)|data\/.*\.parquet)$/.test(f.name)))invalid('Use a LeRobot ZIP containing only meta and data. No media will be uploaded.')
 }
 const req=typeof input==='string'?{kind:'hf',source:input.trim().replace(/^hf:|^https:\/\/huggingface.co\/datasets\//,'')}:{kind:'zip',data:await encode(input)}
 const signal=AbortSignal.timeout(55000)
 const interrupted=():never=>invalid((signal.aborted?'Conversion timed out.':'Conversion was interrupted.')+
  ' Check your connection and choose Send for conversion again. Your selection is still here.')
 const r=await fetch('/api/fit',{method:'POST',headers:{'Content-Type':'application/json','X-Kinetic':'1'},redirect:'error',credentials:'omit',
  body:JSON.stringify({...req,operation:'inspect'}),signal}).catch(interrupted)
 if(!r.ok)invalid((await r.json().catch(()=>null))?.error||'Telemetry import unavailable. Try a local file.')
 const buf=await r.arrayBuffer().catch(interrupted)
 if(buf.byteLength>4000000||await digest(buf)!==r.headers.get('X-Checksum-SHA256'))invalid('Incomplete telemetry download. Choose Send for conversion again.')
 const files=unzipSync(new Uint8Array(buf)),info=JSON.parse(strFromU8(files['info.json']))
 const content=strFromU8(files['table.csv'])
 return prepare(csv(content),{kind:typeof input==='string'?'hf':'lerobot',digest:await sha(info.source+'\n'+content),label:info.source},info.fps,info.episodes,info)
}
export function kindOf(file:File){
 if(/\.(mp4|mov|webm)$/i.test(file.name))return 'camera' as const
 if(/\.(wav|ogg|mp3|m4a)$/i.test(file.name))return 'audio' as const
 if(/\.txt$/i.test(file.name))return 'notes' as const
 return 'document' as const
}
export function guess(name:string,episodes:Episode[]){
 // Match padded identifiers without rounding 64-bit recording IDs. An explicit
 // episode token takes priority over camera numbers and dates in the filename.
 const tokens=name.replace(/\.[^.]+$/,'').split(/[^a-z0-9]+/i).filter(Boolean)
 const explicit=tokens.filter((_,i)=>tokens[i-1]?.toLowerCase()==='episode')
 const canonical=(key:string)=>/^\d+$/.test(key)?key.replace(/^0+(?=\d)/,''):key
 const ids=new Set((explicit.length?explicit:tokens).map(canonical))
 if(explicit.length&&ids.size!==1)return null
 const candidates=episodes.filter(e=>ids.has(canonical(e.label)))
 return candidates.length===1?candidates[0].id:null
}
