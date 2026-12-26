import type {Item} from './workspaceApi.ts'

export type Family={original:Item,attempts:Item[],recoveredBy?:Item}
export type Retakes={families:Family[],byId:Map<string,Family>,invalid:Map<string,string>}

function chronological(a:Item,b:Item){
 const time=(item:Item)=>Date.parse(item.created)||0
 return time(a)-time(b)||(a.id<b.id?-1:a.id>b.id?1:0)
}
function decided(item:Item){
 return !!item.reviewedBy?.trim()&&!!item.reviewedAt&&Number.isFinite(Date.parse(item.reviewedAt))
}
function accepted(item:Item){
 return item.review==='accepted'&&decided(item)&&item.hold===false&&
  item.result.status==='ready'&&(item.audit==='consistent'||item.audit==='inspect')
}

// The parent reference names a take within a project. Family lookups, on
// the other hand, always use workspace item IDs. Never infer a link by time.
export function retakes(items:Item[]):Retakes{
 const families:Family[]=[],byId=new Map<string,Family>(),invalid=new Map<string,string>()
 const projects=new Map<string,Map<string,Item|null>>()
 const ids=new Set<string>()
 const ordered=[...items].sort(chronological)
 for(const item of ordered){
  if(ids.has(item.id))invalid.set(item.id,'Duplicate workspace item ID.')
  ids.add(item.id)
  let index=projects.get(item.projectId)
  if(!index)projects.set(item.projectId,index=new Map())
  index.set(item.takeId,index.has(item.takeId)?null:item)
 }

 const roots:Item[]=[],children=new Map<Item,Item[]>()
 for(const item of ordered){
  if(invalid.has(item.id))continue
  const {id,projectId,takeId,parentTakeId,origin,simulated}=item
  const index=projects.get(projectId)!
  const reject=(message:string)=>invalid.set(id,message)
  if(!id?.trim()||!projectId?.trim()||!takeId?.trim())reject('Missing workspace or take ID.')
  else if(index.get(takeId)===null)reject('Duplicate take ID in this project.')
  else if(simulated!==(origin==='fixture'||origin==='test'))reject('Recording source and simulation label differ.')
  else if(parentTakeId===undefined)roots.push(item)
  else{
   const parent=index.get(parentTakeId)
   if(parent===undefined)reject('Parent take missing from this project.')
   else if(parent===null)reject('Parent take ID is ambiguous.')
   else if(parent.task.object!==item.task.object||parent.task.bin!==item.task.bin)reject('Task changed from the parent take.')
   else if(parent.simulated!==simulated)reject('Simulation and recording cannot be linked.')
   else{
    let list=children.get(parent)
    if(!list)children.set(parent,list=[])
    list.push(item)
   }
  }
 }

 // Invalid attempts cannot become new roots. Propagate only down that branch,
 // leaving eligible siblings and their descendants available to a reviewer.
 const broken=ordered.filter(item=>invalid.has(item.id))
 for(let i=0;i<broken.length;i++){
  for(const child of children.get(broken[i])??[]){
   invalid.set(child.id,'Earlier attempt has an invalid link.')
   broken.push(child)
  }
 }

 // Each valid item has at most one parent. Starting at roots visits each
 // complete path once and cannot enter a cycle. No recursive call stack.
 for(const original of roots){
  if(!children.has(original))continue
  const attempts=[original]
  const family:Family={original,attempts}
  const needsRetry=original.hold||(original.review==='excluded'&&decided(original))
  for(let i=0;i<attempts.length;i++){
   const item=attempts[i]
   byId.set(item.id,family)
   // Credit the first team acceptance, even when branches were imported
   // out of order. A tie retains the earlier attempt in traversal order.
   if(i>0&&needsRetry&&accepted(item)&&(!family.recoveredBy||
     Date.parse(item.reviewedAt!)<Date.parse(family.recoveredBy.reviewedAt!)))family.recoveredBy=item
   for(const child of children.get(item)??[])attempts.push(child)
  }
  families.push(family)
 }
 // All remaining parented items are in, or downstream of, a cycle.
 for(const item of ordered){
  if(item.parentTakeId!==undefined&&!invalid.has(item.id)&&!byId.has(item.id))
   invalid.set(item.id,'Cycle in retry history.')
 }
 return {families,byId,invalid}
}
