import {propose,verify,swap,embed} from './label.ts'
import {context,guard} from '../../src/evidence.ts'
import type {Gateway} from './gateway.ts'
import type {Pick} from './evidence.ts'
import type {Pack} from '../../src/field.ts'
import type {Label,Score} from '../../src/semantic.ts'

export async function annotate(client:Gateway,p:Pack,picks:(Pick&{target:Score})[],windows:NonNullable<Label['window']>[],controls:boolean,progress?:(episodes:number)=>void){
  const get=(n:number)=>picks.filter(x=>x.id===n).map(x=>({close:x.close,open:x.open,frame:x.wrist,color:x.target.choice,model:x.target}))
  const work=p.episodes.map(ep=>{
   const win=windows.find(w=>w.last===ep.id),events=get(ep.id)
   const evidence=context(ep.task,events,win,win?get(win.first):[])
   return {events,evidence,ep,win}
  })
  const labels:Label[]=[]
  for(const {events,evidence,ep,win} of work){
   const proposed=await propose(client,evidence)
   const check=proposed.instruction?await verify(client,evidence,proposed.instruction):undefined
   const flags=guard(evidence,events,proposed,check,ep.part)
   labels.push({episode:ep.id,events,proposed,check,window:win,flags,related:[]})
   if(progress)progress(labels.length)
   else if(ep.id%10===0)console.log('labels',ep.id)
  }
  // Contrast only the target colors. Calls stay separate and Prism never sees the expected answer.
  const swaps:Record<number,Score>={}
  if(controls)for(const [i,{evidence,ep}] of work.entries()){
   const t=labels[i].proposed.instruction
   if(t&&swap(t)!==t)swaps[ep.id]=await verify(client,evidence,swap(t))
  }
  // Neighbors must belong to another recording. A single recording (even
  // across multiple cuts) has no candidates, so send no embedding request.
  const sources=new Set(labels.flatMap((l,i)=>l.proposed.instruction?[p.episodes[i].source||p.episodes[i].id]:[]))
  if(sources.size<2)return {labels,swaps}
  const vec=await embed(client,labels.map(l=>l.proposed.instruction))
  for(const [i,row] of labels.entries()){
   const a=vec.get(row.proposed.instruction)
   if(!a)continue
   row.related=labels.flatMap((other,j)=>{
    if(i===j||p.episodes[i].source&&p.episodes[i].source===p.episodes[j].source)return []
    const b=vec.get(other.proposed.instruction)
    if(!b)return []
    return [{episode:other.episode,score:+a.reduce((s,n,q)=>s+n*b[q],0).toFixed(5)}]
   }).sort((a,b)=>b.score-a.score).slice(0,3)
  }
  return {labels,swaps}
}
