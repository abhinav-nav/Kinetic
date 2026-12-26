import {strToU8,zipSync} from 'fflate'
import {reviewFile,type Dataset} from './desk.ts'
import {boundaries,sourceURL} from './field.ts'

import {canUse} from './semantic.ts'
import {gripSchema,gripTargets} from './grips.ts'
import {linkedHold} from './labelFlags.ts'
import {buildWindows,type WindowShape} from './actionWindows.ts'
export type Options={pending:boolean,trim:boolean,semantic?:boolean,windows?:WindowShape}
export function plan(data:Dataset,{pending,trim,semantic}:Options){
 const p=data.field!.pack
 // Assign entire recording groups before filtering, so reviewing or
 // excluding an episode can never move its sibling across partitions.
 const keys=p.episodes.map(c=>c.source?'source:'+c.source:'episode:'+c.id)
 const groups=[...new Set(keys)]
 const holdout=new Set(groups.filter((_,i)=>i%5===4))
 if(groups.length>1&&!holdout.size)holdout.add(groups.at(-1)!)
 const naive=new Set(keys.filter((_,i)=>i%5===4))
 const overlap=new Set(keys.filter((k,i)=>i%5!==4&&naive.has(k))).size
 const items=data.report.episodes.map((e,i)=>{
  const clip=p.episodes[i],decision=data.checks[clip.id]?.decision??'pending'
  const label=data.field?.annotations?.labels[i]
  const prior=semantic?linkedHold(data,i):undefined
  const blockedBy=prior?{episode:prior.episode,reason:prior.reason,camera:prior.camera,frame:prior.frame}:undefined
  const accepted=!prior&&decision==='keep'&&!!label&&data.checks[clip.id]?.accepted===label.proposed.instruction
  const allowed=!prior&&decision!=='flag'&&!data.checks[clip.id]?.flag&&(!semantic||canUse(label)&&(accepted||pending&&decision==='pending'))
  const split:'omit'|'train'|'validation'=!allowed||e.status==='hold'||decision==='exclude'||(!pending&&decision==='pending')?'omit':
   holdout.has(keys[i])?'validation':'train'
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
export function exportSplit(data:Dataset,options:Options,reader?:string,forecast?:string){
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
 const semanticFiles:Record<string,Uint8Array>={}
 const batch=data.field.annotations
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
  if(options.windows&&forecast)semanticFiles['forecast.py']=strToU8(forecast)
  const jsonLines=(rows:unknown[])=>strToU8(rows.map(x=>JSON.stringify(x)).join('\n')+'\n')
  const grips=gripTargets(data,report)
  semanticFiles['training/grips.jsonl']=grips.length?jsonLines(grips):new Uint8Array()
  semanticFiles['training/tasks.jsonl']=jsonLines(tasks.map((task,task_index)=>({task_index,task})))
  semanticFiles['training/annotations.jsonl']=jsonLines(evidence)
  for(const key of ['train','validation'] as const)semanticFiles['training/'+key+'.csv']=strToU8(splits[key].join('\n')+'\n')
 }
 const manifest={
  version:'kinetic.split.v1',semantics:options.semantic&&batch?{run:batch.run,models:batch.models,returnRule:'kinetic.return.v1',
   mapping:'training/*.csv uses task_index from training/tasks.jsonl. Root CSVs retain the source task indices. No validation of physical success.'}:undefined,source:sourceURL(p),repo:p.repo,revision:p.revision,license:p.license,
  licenseURL:p.license==='CC-BY-4.0'?'https://creativecommons.org/licenses/by/4.0/':undefined,
  transformations:'Flattened Parquet action/state arrays. Original episode, frame, task and timestamps retained. Video references only. Camera SHA-256 values identify the Kinetic viewing proxies.',
  format:p.format,robot:p.robot,fps:p.fps,cameras:p.cameras,actions:p.actions,states:p.states,
  options,draft:!!report.pending,partition:'Every fifth distinct source in index order for validation (last if 2–4 groups). Episode ID where source is unknown. Assigned before exclusions. Overlap is the hypothetical count from splitting every fifth episode instead.',
  intervals:'Zero-based [first,endExclusive) per episode. Add camera.first for source file frame. Trim preserves six unchanged samples before/after movement plus the boundary. Omitted episodes have zero rows.',
  ...report}
 return zipSync({
  ...semanticFiles,
  'manifest.json':strToU8(JSON.stringify(manifest,null,2)),
  'review.json':strToU8(JSON.stringify(reviewFile(data),null,2)),
  'train.csv':strToU8(train.join('\n')+'\n'),
  'validation.csv':strToU8(validation.join('\n')+'\n')
 },{level:4,mtime:new Date(2020,0,1)})
}
