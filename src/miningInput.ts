import {planMining} from './evidence.ts'
import {collections,importFolder,type FieldResult,type Key,type Pack} from './field.ts'
import {digest} from './fileDigest.ts'
import {fromField,type Dataset} from './desk.ts'
import type {Label} from './semantic.ts'

export type EvidenceFrame={
 episode:number,frame:number,camera:number,role:'wrist'|'before'|'after',
 file:string,sha256:string,original:number
}
export type EvidenceGroup={episode:number,role:'pick'|'cut'|'continuous',close?:number,open?:number,frames:EvidenceFrame[]}
export function selection(input:FieldResult){
 const {layout,pairs,summary}=planMining(input)
 const {p,wrist,external,events}=layout
 const clips=new Map(p.episodes.map(c=>[c.id,c]))
 const capture=(episode:number,frame:number,camera:number,role:EvidenceFrame['role']):EvidenceFrame=>{
  const cam=clips.get(episode)!.cameras[camera]
  return {episode,frame,camera,role,file:cam.file,sha256:cam.sha256,original:frame+cam.first}
 }
 const groups:EvidenceGroup[]=events.flatMap((list,i)=>list.map(e=>{
  const episode=p.episodes[i].id
  return {episode,role:'pick' as const,close:e.close,open:e.open,frames:[capture(episode,e.wrist,wrist,'wrist')]}
 }))
 for(const pair of pairs)groups.push({episode:pair.last,role:pair.first===pair.last?'continuous':'cut',
  frames:[capture(pair.first,pair.left,external,'before'),capture(pair.last,pair.right,external,'after')]})
 return {groups,summary,layout,pairs}
}

export function referenceKey(pack:Pack){
 return (Object.keys(collections) as Key[]).find(k=>collections[k].id===pack.repo&&collections[k].revision===pack.revision)
}

// Reuse is deliberately strict. Compare actual camera digests, every recorded
// value by channel name and both sides of every cut, even for sparse episode IDs.
export async function referenceFile(input:FieldResult,reference:FieldResult){
 const reject=():never=>{throw Error('This selection differs from the reference recordings. Generate new labels for this folder.')}
 const {field,report}=input,p=field.pack,ref=reference.field.pack
 const batch=reference.field.annotations
 if(!batch||!field.manifestHash||!reference.field.key||referenceKey(p)!==reference.field.key||
    p.robot!==ref.robot||p.format!==ref.format||p.fps!==ref.fps||p.cameras.length!==ref.cameras.length)return reject()
 const {pairs}=selection(input)
 const actions=p.actions.map(c=>ref.actions.indexOf(c))
 const states=p.states.map(c=>ref.states.indexOf(c))
 const cameras=p.cameras.map(c=>ref.cameras.indexOf(c))
 if([...actions,...states,...cameras].some(i=>i<0))return reject()
 const mapping=new Map<number,number>()
 const matches=p.episodes.map((clip,i)=>{
  const indices=ref.episodes.flatMap((other,j)=>{
   if(other.source!==clip.source||other.part!==clip.part||other.task!==clip.task||other.frames!==clip.frames)return []
   return clip.cameras.every((cam,k)=>{
    const known=other.cameras[cameras[k]]
    return cam.sha256===known.sha256&&cam.original===known.original&&cam.first===known.first&&
     JSON.stringify(cam.repeats)===JSON.stringify(known.repeats)
   })?[j]:[]
  })
  if(indices.length!==1)return reject()
  const j=indices[0],known=reference.report.episodes[j]
  if(mapping.has(known.episodeIndex))return reject()
  if(report.episodes[i].samples.some((row,n)=>{
   const v=known.samples[n]
   return !v||row.time!==v.time||row.frame!==v.frame||row.taskIndex!==v.taskIndex||
    actions.some((a,m)=>v.action[a]!==row.action[m])||states.some((a,m)=>v.state?.[a]!==row.state?.[m])
  }))return reject()
  mapping.set(known.episodeIndex,clip.id)
  return j
 })
 const labels=matches.map(j=>{
  const label=structuredClone(batch.labels[j])
  label.episode=mapping.get(label.episode)!
  if(label.window){
   const w=label.window
   w.first=mapping.get(w.first)??reject()
   w.last=mapping.get(w.last)??reject()
   if(!pairs.some(pair=>w.first===pair.first&&w.last===pair.last&&w.left===pair.left&&w.right===pair.right))return reject()
  }
  label.related=label.related.flatMap(r=>mapping.has(r.episode)?[{...r,episode:mapping.get(r.episode)!}]:[])
  return label
 })
 return labelFile(field.manifestHash,batch.models,labels)
}
export async function labelFile(source:string,models:string[],labels:Label[]){
 const payload={version:'kinetic.folder.v1',source,models,labels}
 const run=await digest(new TextEncoder().encode(JSON.stringify(payload)).buffer)
 return new File([JSON.stringify({run,...payload})],'kinetic-labels.json',{type:'application/json'})
}

// Treat labels as a new dataset revision, leaving saved motion-only projects
// untouched. Keep notes and motion decisions. No keep becomes a confirmation.
export async function attachFile(data:Dataset,file:File,existingFile=false):Promise<Dataset>{
 const field=data.field
 if(!field?.manifestHash||!field.files||field.annotations||field.documents?.length!==1)throw Error('Open the original unlabelled folder first.')
 if(file.name!=='kinetic-labels.json')file=new File([file],'kinetic-labels.json',{type:'application/json'})
 const recordings=field.pack.episodes.flatMap(c=>c.cameras.map(a=>field.files!.get(a.file)!))
 const fresh=await importFolder([...field.documents,file,...recordings])
 if(fresh.field.manifestHash!==field.manifestHash||!fresh.field.annotations)throw Error('The source recording has changed. Reopen the folder.')
 return {...fromField(fresh),episode:data.episode,checks:data.checks,pendingLabels:{from:data.project?.name,needsFile:!existingFile}}
}
