import React,{useEffect,useMemo,useRef,useState} from 'react'
import {ArrowRight,Columns2,GitBranch,RefreshCw} from 'lucide-react'
import {cap} from './domain.ts'
import {jpegSize} from './forensics.ts'
import {retryPreview} from './retryPreview.ts'
import {retakes} from './retakes.ts'
import {team,TeamError,type Item,type Responses} from './workspaceApi.ts'
import './retakeCard.css'

type Props={record:Responses['open'],items:Item[],busy:boolean,open:(id:string)=>void}
type Still=Responses['retryFrame']
type Pair={before:Still,after:Still}
const short=(x:Item)=>x.takeId.slice(0,7).toUpperCase()
const at=(ms:number)=>(ms/1000).toFixed(3)+' s'
function decision(x:Item){
 if(x.review!=='pending')return cap(x.review)
 return x.hold?'On hold':x.audit==='inspect'?'Inspect':'Pending'
}

function Frame({item,image,role,current,onError}:{
 item:Item,image:Still,role:string,current:boolean,onError:()=>void
}){
 return <figure>
   <figcaption>
    <strong>{role}{current?' · Current':''}</strong>
    <span>{short(item)} · {at(image.at)}</span>
   </figcaption>
   <img src={image.jpeg} alt={role+' '+short(item)+' at '+at(image.at)} onError={onError} width={640} height={360}/>
   <p>{item.reason||item.result.reason}</p>
 </figure>
}

function Attempts({record,items,busy,open,relative,choose,choices,recovered}:Props&{
 relative?:Item,choose:(id:string)=>void,choices:Item[],recovered?:Item
}){
 const [pair,show]=useState<Pair>()
 const [failure,warn]=useState('')
 const [loading,wait]=useState(false)
 const request=useRef<AbortController|null>(null)
 const {item}=record
 const parent=relative?.takeId===item.parentTakeId
 const before=parent?relative:item,after=parent?item:relative
 useEffect(()=>()=>{request.current?.abort();request.current=null},[])
 function clear(){
  request.current?.abort();request.current=null
  wait(false);show(undefined);warn('')
 }
 async function compare(){
  if(!relative||busy||request.current)return
  const controller=new AbortController()
  request.current=controller
  wait(true);warn('')
  try{
   const here=retryPreview(record)
   if(!here)throw Error('Missing local JPEG')
   jpegSize(here.jpeg)
   const there=await team('retryFrame',{id:item.id,otherId:relative.id},controller.signal)
   if(controller.signal.aborted||request.current!==controller)return
   if(here.takeId!==item.takeId||there.takeId!==relative.takeId||!Number.isSafeInteger(there.at)||there.at<0)
    throw Error('Unexpected frame')
   jpegSize(there.jpeg)
   show(parent?{before:there,after:here}:{before:here,after:there})
  }catch(error){
   if(controller.signal.aborted||request.current!==controller)return
   warn(error instanceof TeamError?error.status===401?'Session expired. Refresh the review to sign in again.':error.message:
    'These frames could not be verified. Refresh the review and try again.')
  }finally{
   if(request.current===controller){request.current=null;wait(false)}
  }
 }
 function unreadable(){clear();warn('A frame could not be displayed. Open the full review to inspect the evidence.')}
 return <section className="panel kw-pad kr-card" aria-label="Linked attempts">
   <div className="kw-line">
    <h3><GitBranch size={17}/> Linked attempts <span className="kw-count">{items.length}</span></h3>
    {recovered&&<span className="kr-recovery">Recovered by {short(recovered)}</span>}
   </div>
   <p className="kr-guide">Each attempt keeps its own evidence and decision.</p>
   <ol>
    {items.map((attempt,index)=>{
     const current=item.id===attempt.id
     return <li key={attempt.id} className="kr-attempt" aria-current={current?'true':undefined}>
       <span className="kr-number">{index+1}</span>
       <div className="kr-name">
        <strong>{index?'Retake':'Original'} · {short(attempt)}{current?' · Current':''}</strong>
        <span>{attempt.parentTakeId?'From '+attempt.parentTakeId.slice(0,7).toUpperCase()+' · ':''}{attempt.submittedBy}</span>
       </div>
       <span className={'kr-verdict '+(attempt.hold?'kr-held':attempt.review==='accepted'?'kr-ok':'')}>{decision(attempt)}</span>
       {!current&&<button type="button" className="kw-link kr-open" disabled={busy} onClick={()=>{clear();open(attempt.id)}}>Open review <ArrowRight/></button>}
     </li>
    })}
   </ol>
   {relative&&<div className="kr-tools">
     {choices.length>1?<label>Compare with
      <select disabled={busy} value={relative.id} onChange={e=>{clear();choose(e.target.value)}}>
       {choices.map(x=><option key={x.id} value={x.id}>{x.takeId===item.parentTakeId?'Parent':'Retake'} · {short(x)} · {decision(x)}</option>)}
      </select>
     </label>:<span>Compare with {parent?'parent':'retake'} {short(relative)}</span>}
     <button type="button" className="secondary" disabled={busy} aria-expanded={!!pair}
      onClick={loading||pair?clear:compare}>
      {loading?<RefreshCw/>:<Columns2/>}{loading?'Cancel comparison':pair?'Hide comparison':'Compare attempts'}
     </button>
   </div>}
   {loading&&<p role="status" className="kr-guide">Loading one frame from the linked take…</p>}
   {failure&&<p role="alert" className="kr-warning">{failure}</p>}
   {pair&&before&&after&&<div className="kr-pair">
    <p>These recordings are unsynchronized. Each time is relative to its own start.</p>
    <div>
      <Frame item={before} image={pair.before} role="Parent" current={before.id===item.id} onError={unreadable}/>
      <Frame item={after} image={pair.after} role="Retake" current={after.id===item.id} onError={unreadable}/>
    </div>
   </div>}
 </section>
}

export const RetakeCard=React.memo(function RetakeCard({record,items,busy,open}:Props){
 const [selected,choose]=useState('')
 const {item,take}=record
 const links=useMemo(()=>retakes(items.map(x=>x.id===item.id?item:x)),[items,item])
 const family=links.byId.get(item.id)
 if(item.parentTakeId&&links.invalid.has(item.id))return <section className="panel kw-pad kr-card">
   <h3>Unlinked retry</h3>
   <p className="kr-guide">Parent {item.parentTakeId.slice(0,7).toUpperCase()} · {links.invalid.get(item.id)} This attempt is reviewed on its own.</p>
 </section>
 if(!family||links.invalid.has(item.id)||family.attempts.length<2)return null
 const choices=take.frames?.length&&item.origin!=='fixture'?family.attempts.filter(x=>
  x.id!==item.id&&x.origin!=='fixture'&&x.projectId===item.projectId&&!links.invalid.has(x.id)&&
  (x.parentTakeId===item.takeId||x.takeId===item.parentTakeId)):[]
 const relative=choices.find(x=>x.id===selected)??choices.find(x=>x.takeId===item.parentTakeId)??
  choices.find(x=>x.id===family.recoveredBy?.id)??choices[0]
 // A new review, revision or selected relative discards both stills. A stale
 // response cannot populate the next card, even if the network ignores abort.
 const key=[item.id,item.version,relative?.id,relative?.version].join('/')
 return <Attempts key={key} record={record} items={family.attempts} busy={busy} open={open}
   relative={relative} choose={choose} choices={choices} recovered={family.recoveredBy}/>
})
