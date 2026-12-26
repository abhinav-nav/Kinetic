import {z} from 'zod'
import {alignChannels,type FieldResult} from './field.ts'
import {comparisons,context,guard,profile} from './evidence.ts'
import type {Label} from './semantic.ts'
import {digest} from './fileDigest.ts'

const id=z.string().regex(/^[0-9a-f]{64}$/)
const index=z.number().int().nonnegative()
function score(choices:string[]){
 return z.object({id,choice:z.string(),probabilities:z.record(z.string(),z.number().min(0).max(1))}).strict()
  .refine(s=>choices.includes(s.choice)&&Object.keys(s.probabilities).length===choices.length&&
   choices.every(k=>s.probabilities[k]!==undefined&&s.probabilities[k]<=s.probabilities[s.choice]+.0001)&&
   Math.abs(1-Object.values(s.probabilities).reduce((n,v)=>n+v,0))<.02)
}
const label=z.object({
 episode:index,events:z.array(z.object({close:index,open:index,frame:index,color:z.string(),model:score(['red','blue','unclear'])})),
 window:z.object({first:index,last:index,left:index,right:index,scene:score(['red','blue','both','none','unclear'])}).optional(),
 proposed:z.object({id,kind:z.enum(['transfer','recovery','inspect']),raw:z.string().max(280).optional(),constraint:z.string().max(120).optional(),
  repair:id.optional(),reason:z.string().max(250),targets:z.array(z.enum(['red','blue'])),instruction:z.string().max(410)}),
 check:score(['supported','contradicted','insufficient']).optional(),flags:z.array(z.string().max(100)),
 related:z.array(z.object({episode:index,score:z.number().min(-1).max(1)})).max(3)
})
const schema=z.object({version:z.literal('kinetic.folder.v1'),source:id,
 models:z.array(z.enum(['clef','sarvam-105b','sarvam-105b-conversations','sarvam-prism','embeddinggemma-2'])).min(1).max(5),labels:z.array(label)}).strict()

export async function importLabels(d:FieldResult,manifest:ArrayBuffer,sidecar:File){
 const reject=()=>{throw Error('The label file does not match the recording or its gripper events. Check kinetic-labels.json.')}
 if(sidecar.size>5000000)reject()
 const {run,...raw}=JSON.parse(await sidecar.text())
 const result=schema.safeParse(raw)
 if(!result.success||await digest(manifest)!==raw.source||await digest(new TextEncoder().encode(JSON.stringify(raw)).buffer)!==run)return reject()
 const {labels,models}=result.data
 validate(d,labels)
 d.field.annotations={labels,run,models}
}
export function validate(d:FieldResult,labels:Label[]){
 const layout=profile(d)
 const {ur,p,events}=layout
 const indexById=new Map(p.episodes.map((clip,i)=>[clip.id,i]))
 const windows=ur?comparisons(p,events):[]
 if(labels.length!==p.episodes.length)throw Error('Missing episode labels')
 for(const [i,l] of labels.entries()){
  const ep=p.episodes[i],w=windows.find(x=>x.last===ep.id),c=l.window
  if(l.episode!==ep.id||l.events.length!==events[i].length||l.events.some((o,j)=>{
   const r=events[i][j]
   return r.close!==o.close||r.open!==o.open||r.wrist!==o.frame||o.color!==o.model.choice
  })||w?.first!==c?.first||w?.last!==c?.last||w?.left!==c?.left||w?.right!==c?.right||
    l.related.some(r=>r.episode===ep.id||!indexById.has(r.episode)||ep.source&&ep.source===p.episodes[indexById.get(r.episode)!].source))
    throw Error('Label evidence does not match the recorded frames.')
  const e=context(ep.task,l.events,c,c?labels[indexById.get(c.first)!].events:[])
  const flags=guard(e,l.events,l.proposed,l.check,ep.part)
  if(JSON.stringify(flags)!==JSON.stringify(l.flags))throw Error('Inconsistent review flags.')
 }
 alignChannels(d.report,layout)
}
