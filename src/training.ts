import {strToU8,zipSync,type Zippable} from 'fflate'
import {digest} from './fileDigest.ts'
import {reviewFile,type Dataset} from './desk.ts'
import {boundaries,sourceURL,type Pack} from './field.ts'

import {canUse} from './semantic.ts'
import {gripSchema,gripTargets} from './grips.ts'
import {linkedHold} from './labelFlags.ts'
import {buildWindows,type WindowShape} from './actionWindows.ts'
export type Options={pending:boolean,trim:boolean,semantic?:boolean,windows?:WindowShape}
export function recordingSplit(p:Pack){
 // Assign entire recording groups before filtering, so reviewing or
 // excluding an episode can never move its sibling across partitions.
 const keys=p.episodes.map(c=>c.source?'source:'+c.source:'episode:'+c.id)
 const groups=[...new Set(keys)]
 const holdout=new Set(groups.filter((_,i)=>i%5===4))
 if(groups.length>1&&!holdout.size)holdout.add(groups.at(-1)!)
 const naive=new Set(keys.filter((_,i)=>i%5===4))
 const overlap=new Set(keys.filter((k,i)=>i%5!==4&&naive.has(k))).size
 const partition=(i:number):'train'|'validation'=>holdout.has(keys[i])?'validation':'train'
 return {keys,groups,partition,overlap}
}
export function plan(data:Dataset,{pending,trim,semantic}:Options){
 const p=data.field!.pack
 const {keys,groups,partition,overlap}=recordingSplit(p)
 const items=data.report.episodes.map((e,i)=>{
  const clip=p.episodes[i],decision=data.checks[clip.id]?.decision??'pending'
  const label=data.field?.annotations?.labels[i]
  const prior=semantic?linkedHold(data,i):undefined
  const blockedBy=prior?{episode:prior.episode,reason:prior.reason,camera:prior.camera,frame:prior.frame}:undefined
  const accepted=!prior&&decision==='keep'&&!!label&&data.checks[clip.id]?.accepted===label.proposed.instruction
  const allowed=!prior&&decision!=='flag'&&!data.checks[clip.id]?.flag&&(!semantic||canUse(label)&&(accepted||pending&&decision==='pending'))
  const split:'omit'|'train'|'validation'=!allowed||e.status==='hold'||decision==='exclude'||(!pending&&decision==='pending')?'omit':
   partition(i)
  const {a,b}=trim&&split!=='omit'?boundaries(e):{a:0,b:e.frameCount}
  return {episode:clip.id,accepted:semantic?accepted:undefined,blockedBy,group:keys[i],part:clip.part,decision,status:e.status,split,task:clip.task,
   first:a,endExclusive:b,rows:split==='omit'?0:b-a,removed:e.frameCount-b+a,cameras:clip.cameras}
 })
 const train=items.filter(i=>i.split==='train'),validation=items.filter(i=>i.split==='validation')
 return {items,overlap,groups:groups.length,train:train.length,validation:validation.length,
  pending:items.filter(i=>i.rows&&i.decision==='pending').length,
  rows:items.reduce((n,x)=>n+x.rows,0),removed:items.reduce((n,x)=>n+x.removed,0)}
}
export function taskCoverage(data:Dataset,report:ReturnType<typeof plan>){
 const labels=data.field?.annotations?.labels
 if(!labels)throw Error('Missing training labels')
 function part(split:'train'|'validation'){
  const tasks=new Map<string,{episodes:number[],rows:number}>()
  let recoveries=0
  for(const [i,row] of report.items.entries()){
   if(row.split!==split)continue
   const {kind,instruction}=labels![i].proposed
   if(kind==='recovery')recoveries++
   const record=tasks.get(instruction)??{episodes:[],rows:0}
   record.episodes.push(row.episode)
   record.rows+=row.rows
   tasks.set(instruction,record)
  }
  return {tasks,counts:{instructions:tasks.size,recoveries}}
 }
 const train=part('train'),validation=part('validation')
 const validationOnly=[...validation.tasks].filter(([text])=>!train.tasks.has(text)).map(([instruction,rows])=>({instruction,...rows}))
 return {version:'kinetic.coverage.v1',train:train.counts,validation:validation.counts,validationOnly}
}
function rgbGuide(options:Options,report:ReturnType<typeof plan>,bundled:boolean,historyReport:boolean){
 const root=bundled?'cameras':'../prepared'
 const split=report.train?'train':'validation'
 const consent=report.pending?', allow_draft=True':''
 return strToU8([
  '# Read RGB observations',
  '',
  'Extract the split and run the following in its root with Python 3.10+, NumPy, ffmpeg and ffprobe installed.',
  bundled?'The cameras folder contains the full prepared MP4s for retained episodes, including any trimmed edges.':
   'Replace ../prepared with your prepared camera folder or the matching Kinetic-review.zip for a reference collection.',
  report.pending?'This split includes unreviewed drafts. Inspect the results before confirming them.':'This split contains reviewed instructions. Contact and task success are unverified.',
  '',
  '    python3 read_training.py . --rgb '+root+(report.pending?' --allow-draft':''),
  '',
  'The command verifies each camera checksum and clock and decodes a sample history per episode. Use Python to read selected batches.',
  '',
  '    from read_training import CameraDataset',
  '    ds = CameraDataset(".", "'+root+'", "'+split+'"'+consent+')',
  '    batch = ds.batch(list(range(min(4, len(ds)))))',
  '    print(batch["views"], batch["rgb"].shape, batch["action"].shape)',
  '    history = ~batch["state_is_pad"]',
  '    loss_mask = ~batch["action_is_pad"]',
  '',
  'RGB is uint8 in batch, '+options.windows!.history+' observed frames, camera, height, width, channel order. The default is 224 pixels square with black padding. These are compressed viewing copies. Use views=["wrist"] or another role from manifest.json to read one camera.',
  '',
  'The final observation is the anchor. The '+options.windows!.horizon+' action targets start there. Only score unpadded targets. For a within-grip loss use grip_action_mask. Grip membership and review evidence depend on future frames. Keep them out of model inputs.',
  '',
  'observation_frame indexes each prepared clip. camera_frame already contains the source offset in camera_original. A trim keeps the original episode clock.',
  ...(historyReport?['',
   '## Check repeated camera inputs','',
   'camera_is_repeat marks an image identical to its predecessor in the same original episode. It is false on padding. camera_first_frame points to the source frame where the identical images began, possibly before a trim. Both arrays follow the camera_frame axes.',
   '',
   '    usable = ~batch["state_is_pad"][:, :, None]',
   '    changed = usable & ~batch["camera_is_repeat"]',
   '',
   'Use changed only to audit observations. Keep the action mask separate. A fixed image can accompany a real command. To compare against Camera report JSON from Prepare split, run','',
   '    python3 read_training.py . --check-history camera-history.json'+(report.pending?' --allow-draft':''),
   '',
   'This checks the split manifest and recomputes counts from the arrays and source repeat indices. It does not decode the original footage.'] : []),
  ''
 ].join('\n'))
}

export const cameraLimitMiB=80
/** Opt-in. Retain the exact checked per-episode clips, including any trimmed edges.
 * Never resolve a missing private upload against a bundled camera of the same name.
 */
export async function exportWithCameras(data:Dataset,options:Options,reader:string,forecast:string,signal:AbortSignal,
 progress:(done:number,total:number)=>void){
 if(!data.field||!options.semantic||!options.windows||!reader)throw Error('Enable training labels and NumPy arrays to export camera observations.')
 const {files,key}=data.field
 const selected=plan(data,options).items.filter(row=>row.rows).flatMap(item=>item.cameras)
 const entries:Zippable={}
 const cap=cameraLimitMiB*1024*1024
 let size=0
 const tooLarge=()=>Error('Camera files exceed '+cameraLimitMiB+' MiB. Turn off camera copies and point the reader to the original folder.')
 progress(0,selected.length)
 for(const [i,camera] of selected.entries()){
  signal.throwIfAborted()
  const name=camera.file
  const path='cameras/'+name
  if(!/^field-[a-z0-9-]+-\d+-\d+\.mp4$/.test(name)||entries[path])throw Error('Invalid or duplicate camera filename.')
  let bytes:ArrayBuffer
  if(files){
   const local=files.get(name)
   if(!local)throw Error('Camera missing. Reopen the complete prepared folder.')
   if(local.size+size>cap)throw tooLarge()
   bytes=await local.arrayBuffer()
  }else{
   if(!key)throw Error('Open the prepared folder again before exporting cameras.')
   const res=await fetch('/assets/'+name,{signal,mode:'same-origin',redirect:'error'})
   if(!res.ok)throw Error('Camera unavailable. Retry or export without camera copies.')
   if(Number(res.headers.get('content-length'))+size>cap)throw tooLarge()
   bytes=await res.arrayBuffer()
  }
  signal.throwIfAborted()
  size+=bytes.byteLength
  if(size>cap)throw tooLarge()
  if(!bytes.byteLength||await digest(bytes)!==camera.sha256)throw Error('Camera checksum mismatch for '+name+'. Reopen the original recordings.')
  signal.throwIfAborted()
  entries[path]=[new Uint8Array(bytes),{level:0}]
  progress(i+1,selected.length)
 }
 signal.throwIfAborted()
 return packageSplit(data,options,reader,forecast,entries)
}

export function exportSplit(data:Dataset,options:Options,reader?:string,forecast?:string){
 return packageSplit(data,options,reader,forecast)
}
// Both export and browser scoring must use the same trimmed, grouped rows
// and exactly the same UTF-8 manifest. Camera bundling affects its hash.
function partition(data:Dataset,options:Options){
 if(options.windows&&!options.semantic)throw Error('Action windows require a semantic export.')
 if(!data.field||data.report.synthetic)throw Error('A recorded field dataset is required.')
 const p=data.field.pack,report=plan(data,options)
 if(!report.rows)throw Error('No eligible rows in this selection.')
 const [header,...lines]=p.csv.trimEnd().split(/\r?\n/),train=[header],validation=[header]
 let offset=0
 for(const [i,c] of p.episodes.entries()){
  const item=report.items[i]
  if(item.rows){
   const out=item.split==='train'?train:validation
   for(let j=item.first;j<item.endExclusive;j++)out.push(lines[offset+j])
  }
  offset+=c.frames
 }
 if(offset!==lines.length||train.length+validation.length-2!==report.rows)throw Error('Unexpected row count.')
 if(p.local&&!data.field.manifestHash)throw Error('Reopen the verified local folder before exporting.')
 return {p,report,header,lines,train,validation}
}

export function splitManifest(data:Dataset,options:Options,report:ReturnType<typeof plan>,media:number){
 const {pack:p,annotations:batch}=data.field!
 return {
  version:'kinetic.split.v1',semantics:options.semantic&&batch?{run:batch.run,models:batch.models,returnRule:'kinetic.return.v1',
   mapping:'training/*.csv uses task_index from training/tasks.jsonl. Root CSVs retain the source task indices. No validation of physical success.'}:undefined,source:sourceURL(p),repo:p.repo,revision:p.revision,license:p.license,
  local:p.local,fieldSha256:p.local?data.field!.manifestHash:undefined,
  licenseURL:p.license==='CC-BY-4.0'?'https://creativecommons.org/licenses/by/4.0/':undefined,
  transformations:'Flattened Parquet action/state arrays. Original episode, frame, task and timestamps retained. '+(media?'Complete viewing clips included for selected episodes.':'Video references only.')+' Camera SHA-256 values identify the Kinetic viewing proxies.',
  media:media?{directory:'cameras',files:media,trimmed:false}:undefined,
  format:p.format,robot:p.robot,fps:p.fps,cameras:p.cameras,actions:p.actions,states:p.states,
  options,draft:!!report.pending,partition:'Every fifth distinct source in index order for validation (last if 2–4 groups). Episode ID where source is unknown. Assigned before exclusions. Overlap is the hypothetical count from splitting every fifth episode instead.',
  intervals:'Zero-based [first,endExclusive) per episode. Add camera.first for source file frame. Trim preserves six unchanged samples before/after movement plus the boundary. Omitted episodes have zero rows.',
  ...report}
}

export function forecastTables(data:Dataset,options:Options,includeCameras:boolean){
 if(!options.semantic||!options.windows||!data.field?.annotations)throw Error('Enable training labels and arrays first.')
 const {report,train,validation}=partition(data,options)
 if(!report.train||!report.validation)throw Error('Include both train and validation episodes.')
 const clips=includeCameras?report.items.reduce((n,r)=>n+(r.rows?r.cameras.length:0),0):0
 const manifest=splitManifest(data,options,report,clips)
 return {manifest,train:train.slice(1),validation:validation.slice(1)}
}

function packageSplit(data:Dataset,options:Options,reader?:string,forecast?:string,media?:Zippable){
 const {p,report,header,lines,train,validation}=partition(data,options)
 const batch=data.field!.annotations
 const semanticFiles:Record<string,Uint8Array>={}
 if(p.local&&reader)semanticFiles['read_training.py']=strToU8(reader)
 if(options.semantic){
  if(!batch)throw Error('Missing semantic inference results.')
  const priorById=new Map(batch.labels.map(l=>[l.episode,l.events]))
  const tasks:string[]=[],evidence:unknown[]=[],splits={train:[header],validation:[header]}
  let cursor=0
  for(const [i,item] of report.items.entries()){
   if(item.rows){
    const label=batch.labels[i]
    if(!canUse(label)||item.split==='omit'||item.episode!==label.episode)throw Error('Unusable label in split')
    const name=label.proposed.instruction
    if(!tasks.includes(name))tasks.push(name)
    const task_index=tasks.indexOf(name)
    for(let n=item.first;n<item.endExclusive;n++){
     const fields=lines[cursor+n].split(',')
     fields[3]=String(task_index)
     splits[item.split==='train'?'train':'validation'].push(fields.join(','))
    }
    const w=label.window
    const earlier=w&&w.first!==w.last?{episode_index:w.first,events:priorById.get(w.first)}:undefined
    if(earlier&&!earlier.events)throw Error('Missing earlier grip evidence')
    evidence.push({grip_schema:gripSchema,episode_index:item.episode,task_index,task:name,source_task:item.task,split:item.split,
     review:item.accepted?'confirmed':'draft',first:item.first,endExclusive:item.endExclusive,prior_grips:earlier,annotation:label})
   }
   cursor+=p.episodes[i].frames
  }
  semanticFiles['training/coverage.json']=strToU8(JSON.stringify(taskCoverage(data,report),null,2))
  if(options.windows)Object.assign(semanticFiles,buildWindows(p,report.items,options.windows,splits))
  if(reader)semanticFiles['read_training.py']=strToU8(reader)
  if(options.windows&&reader)semanticFiles['RGB.md']=rgbGuide(options,report,!!media,reader.includes('kinetic.camera-history.v1'))
  if(options.windows&&forecast)semanticFiles['forecast.py']=strToU8(forecast)
  const jsonLines=(rows:unknown[])=>strToU8(rows.map(x=>JSON.stringify(x)).join('\n')+'\n')
  const grips=gripTargets(data,report)
  semanticFiles['training/grips.jsonl']=grips.length?jsonLines(grips):new Uint8Array()
  semanticFiles['training/tasks.jsonl']=jsonLines(tasks.map((task,task_index)=>({task_index,task})))
  semanticFiles['training/annotations.jsonl']=jsonLines(evidence)
  for(const key of ['train','validation'] as const)semanticFiles['training/'+key+'.csv']=strToU8(splits[key].join('\n')+'\n')
 }
 const manifest=splitManifest(data,options,report,media?Object.keys(media).length:0)
 return zipSync({
  ...media,...semanticFiles,
  'manifest.json':strToU8(JSON.stringify(manifest,null,2)),
  'review.json':strToU8(JSON.stringify(reviewFile(data),null,2)),
  'train.csv':strToU8(train.join('\n')+'\n'),
  'validation.csv':strToU8(validation.join('\n')+'\n')
 },{level:4,mtime:new Date(2020,0,1)})
}
