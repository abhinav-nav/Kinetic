import {useState} from 'react'
import {ArrowRight} from 'lucide-react'
import type {Dataset} from './desk.ts'
import type {plan,Options} from './training.ts'
import type {Visit} from './SplitReviews.tsx'
import {splitStart} from './splitStart.ts'
import './splitStart.css'

const constraints={
 flagged:'Inspect the flagged evidence before changing a decision.',
 integrity:'A data check blocks export. Inspect the recorded motion and source files.',
 withheld:'The proposal lacks enough evidence. Inspect the recording or export kept motion without labels.',
 linked:'An earlier flagged grip blocks this recovery.',
 excluded:'Excluded episodes stay out until you reopen them.',
 kept:'Review the selected evidence.',
 ready:''
}
const categories={flagged:'Flagged',linked:'Linked hold',integrity:'Data hold',withheld:'Withheld',
 ready:'Awaiting review',excluded:'Excluded',kept:'Kept'}
type Props={data:Dataset,options:Options,result:ReturnType<typeof plan>,draft:()=>void,match:()=>void,
 open:(target:Visit['target'],semantic:boolean)=>void}
function Omissions({work,open}:{work:ReturnType<typeof splitStart>,open:Props['open']}){
 const [episode,pick]=useState<number>()
 const {omitted,explain}=work
 const current=omitted.find(item=>item.id===episode)??omitted[0]
 if(!current)return null
 const {reason,selected}=explain(current)
 const groups=new Map<keyof typeof categories,typeof omitted>()
 for(const item of omitted){
  if(!groups.has(item.state))groups.set(item.state,[])
  groups.get(item.state)!.push(item)
 }
 return <details className="sp-omit">
  <summary>Why {omitted.length} {omitted.length===1?'episode is':'episodes are'} omitted</summary>
  <select aria-label="Omitted episode" value={current.id} onChange={e=>pick(+e.target.value)}>
   {[...groups].map(([state,items])=><optgroup key={state} label={categories[state]+' · '+items.length}>
    {items.map(item=><option key={item.id} value={item.id}>Episode {item.id} · {categories[state]}</option>)}
   </optgroup>)}
  </select>
  <p role="status">{current.rows.toLocaleString('en-US')} source rows · {reason}</p>
  <button onClick={()=>open(selected,selected.semantic)}>{current.id===selected.episode?'Open evidence':'Open flagged source'} · Episode {selected.episode} <ArrowRight/></button>
 </details>
}

export function SplitStart({data,options,result,draft,match,open}:Props){
 const work=splitStart(data,options,result)
 const {preview,counts,ready,next,missing}=work
 const {train,validation,rows,pending,groups}=counts
 const total=counts.items.length
 const omitted=work.omitted.length
 const compare=!!options.semantic&&validation>0
 const one=groups===1
 const actionable=next?.state==='ready'
 const first=options.semantic?'Confirm a label':'Keep an episode'
 const title=preview?'Draft preview':!rows?'Nothing selected':pending?'Draft selection':options.semantic?'Confirmed labels':'Kept motion'
 const button=preview?compare?'Compare draft grips':'Use draft':compare?'Compare grip paths':''
 const note=!ready&&next?constraints[next.state]:
  preview?first+' for a reviewed split. '+(compare?'Comparing grips selects a draft and leaves labels pending.':'Use the draft to include pending episodes.'):
  !rows?first+' before exporting.'+(options.semantic?' Kept motion still needs label review.':''):
  missing&&actionable&&next.split===missing?'Review episode '+next.episode+' to fill the '+(missing==='train'?'training':'validation')+' partition.':
  pending?'Clear the draft option to export only reviewed episodes.':
  compare&&train?'Compare each validation grip with the closest training motion.':''
 return <><section className="sp-start" data-export={!!result.rows} aria-label="Split selection">
  <div aria-live="polite" aria-atomic="true">
   <div className="sp-title"><h3>{title}</h3>{rows>0&&<span data-draft={pending>0}>{pending?pending+' pending':(train+validation)+' reviewed'}</span>}</div>
   {!!rows&&<>
    <div className="sp-bar" aria-hidden="true">{[train,validation,omitted].map((n,i)=><i key={i} style={{flex:n}}/>)}</div>
    <div className="split-counts">{[[train,'Train'],[validation,'Validation'],[omitted,'Omitted'],[rows.toLocaleString('en-US'),'Rows']].map(([n,s])=><div key={s}><b>{n}</b><span>{s}</span></div>)}</div>
   </>}
   {note&&<p>{note}</p>}
   {one&&<p>{data.field!.pack.episodes[0].source?'This recording stays in train.':'This episode stays in train.'} Open a dataset with another independent recording to get a validation set.</p>}
  </div>
  {(next||button)&&<div className="sp-actions">
   {next&&<button onClick={()=>open(next,next.semantic)}>{actionable?'Review':'Inspect'} episode {next.episode}</button>}
   {button&&<button onClick={()=>{if(preview)draft();if(compare)match()}}>{button} <ArrowRight/></button>}
  </div>}
 </section>
 <Omissions work={work} open={open}/></>
}
