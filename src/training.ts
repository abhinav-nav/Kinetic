import {strToU8,zipSync} from 'fflate'
import {reviewFile,type Dataset} from './desk.ts'
import {boundaries,sourceURL} from './field.ts'

export type Options={pending:boolean,trim:boolean}
export function plan(data:Dataset,{pending,trim}:Options){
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
  const split=e.status==='hold'||decision==='exclude'||(!pending&&decision==='pending')?'omit':
   holdout.has(keys[i])?'validation':'train'
  const {a,b}=trim&&split!=='omit'?boundaries(e):{a:0,b:e.frameCount}
  return {episode:clip.id,group:keys[i],part:clip.part,decision,status:e.status,split,task:clip.task,
   first:a,endExclusive:b,rows:split==='omit'?0:b-a,removed:e.frameCount-b+a,cameras:clip.cameras}
 })
 const train=items.filter(i=>i.split==='train'),validation=items.filter(i=>i.split==='validation')
 return {items,overlap,groups:groups.length,train:train.length,validation:validation.length,
  pending:items.filter(i=>i.rows&&i.decision==='pending').length,
  rows:items.reduce((n,x)=>n+x.rows,0),removed:items.reduce((n,x)=>n+x.removed,0)}
}
export function exportSplit(data:Dataset,options:Options){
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
 const manifest={
  version:'kinetic.split.v1',source:sourceURL(p),repo:p.repo,revision:p.revision,license:p.license,
  licenseURL:p.license==='CC-BY-4.0'?'https://creativecommons.org/licenses/by/4.0/':undefined,
  transformations:'Flattened Parquet action/state arrays. Original episode, frame, task and timestamps retained. Video references only. Camera SHA-256 values identify the Kinetic viewing proxies.',
  format:p.format,robot:p.robot,fps:p.fps,cameras:p.cameras,actions:p.actions,states:p.states,
  options,draft:!!report.pending,partition:'Every fifth distinct source in index order for validation (last if 2–4 groups). Episode ID where source is unknown. Assigned before exclusions. Overlap is the hypothetical count from splitting every fifth episode instead.',
  intervals:'Zero-based [first,endExclusive) per episode. Add camera.first for source file frame. Trim preserves six unchanged samples before/after movement plus the boundary. Omitted episodes have zero rows.',
  ...report}
 return zipSync({
  'manifest.json':strToU8(JSON.stringify(manifest,null,2)),
  'review.json':strToU8(JSON.stringify(reviewFile(data),null,2)),
  'train.csv':strToU8(train.join('\n')+'\n'),
  'validation.csv':strToU8(validation.join('\n')+'\n')
 },{level:4,mtime:new Date(2020,0,1)})
}
