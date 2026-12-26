import React,{useEffect,useRef,useState} from 'react'
import {ArrowRight,Check,ChevronRight,Clock3,LogOut,RefreshCw,RotateCcw,ShieldCheck,TriangleAlert,X} from 'lucide-react'
import {cap,other,time} from './domain.ts'
import {TaskLine} from './view.tsx'
import {ReviewDetail} from './Workspace.tsx'
import {sample,type SampleSnapshot} from './sampleApi.ts'
import {TeamError,type Item,type Responses} from './workspaceApi.ts'
import './sampleReview.css'

type Detail=Responses['open']
type Action='claim'|'release'|'accepted'|'excluded'
type Props={initial:SampleSnapshot,leave:(message?:string)=>void}
type Run=(label:string,action:()=>Promise<void>)=>void
const expired='Sample session expired. Start a new sample to review the transfers again.'
const number=(i:number)=>String(i+1).padStart(2,'0')
const order=(item:Item)=>item.hold?(item.result.status==='block'?0:1):2
const pending=(item:Item)=>item.review==='pending'
const changed=(item:Item)=>item.hold&&/after placement|landing area|settled position/i.test(item.reason)
const activeClaim=(item:Item,now:number)=>item.claim&&Date.parse(item.claim.expires)>now?item.claim:null

function observation(item:Item){
 const {object,bin}=item.task
 const extra=other(object)
 if(item.result.status==='block')return {
  title:cap(extra)+' moved first',
  action:'At '+time(item.result.onset)+', watch the '+extra+' block while '+object+' is still at home.',
  finding:'The '+extra+' block moved before the requested transfer.'
 }
 if(changed(item))return {
  title:'Placement changed',
  action:'Watch past '+time(item.result.at)+'. Does '+object+' stay in the '+bin+' bin after it settles?',
  finding:cap(object)+' moved again after settling, then finished in '+bin+'.'
 }
 if(item.hold||item.audit==='inspect')return {
  title:item.hold?'Evidence on hold':'Inspect the evidence',
  action:item.reason||item.result.reason,
  finding:item.reason||item.result.reason
 }
 return {
  title:'Stable transfer',
  action:'Check that only '+object+' moves and stays in '+bin+' through the final frame.',
  finding:'The requested block settled while the other stayed home.'
 }
}

function Comparison({rows}:{rows:Item[]}){
 return <table className="ks-comparison" aria-label="Final frame, full motion and human decision for each take">
    <thead><tr><th scope="col">Take</th>{rows.map((x,i)=><th scope="col" key={x.id}>{number(i)}</th>)}</tr></thead>
    <tbody>
     <tr><th scope="row">Final frame</th>{rows.map(x=><td key={x.id}><span className={x.finalFramePass?'ks-pass':'ks-held'}>{x.finalFramePass?'Pass':'Hold'}</span></td>)}</tr>
     <tr><th scope="row">Full motion</th>{rows.map(x=><td key={x.id}><span className={x.hold?'ks-held':'ks-pass'}>{x.hold?'Hold':'Eligible'}</span></td>)}</tr>
     <tr><th scope="row">Your decision</th>{rows.map(x=><td key={x.id}><span className={pending(x)?'ks-wait':'ks-'+x.review}>{pending(x)?'Pending':cap(x.review)}</span></td>)}</tr>
    </tbody>
   </table>
}

function Queue({snapshot,rows,now,open,busy,refresh}:{
 snapshot:SampleSnapshot,rows:Item[],now:number,open:(id:string)=>void,busy:boolean,refresh:()=>void
}){
 const remaining=rows.filter(pending)
 const next=remaining.find(x=>activeClaim(x,now)?.userId===snapshot.user.id)||
  remaining.find(x=>!activeClaim(x,now))
 const total=rows.length,passed=rows.filter(x=>x.finalFramePass).length
 const hidden=rows.filter(x=>x.hold&&x.finalFramePass)
 const accepted=rows.filter(x=>x.review==='accepted').length
 const excluded=rows.filter(x=>x.review==='excluded').length
 const optional=rows.filter(x=>!x.hold&&x.review==='excluded').length
 const task=rows[0]?.task
 const sameTask=task&&rows.every(x=>x.task.bin===task.bin&&x.task.object===task.object)
 if(!total)return <div className="panel kw-pad kw-zero">
   <h2>No sample takes available</h2>
   <button className="secondary" onClick={refresh} disabled={busy}><RefreshCw/> Refresh sample</button>
 </div>
 const done=remaining.length===0
 const hiddenSummary=sameTask&&hidden.some(x=>x.result.status==='block')&&hidden.some(changed)?
  'The last frame hid two problems. '+cap(other(task.object))+' moved first in one take. '+cap(task.object)+' moved again after placement in another.':
  hidden.length===1?'1 held take passed the final-frame check.':hidden.length+' held takes passed the final-frame check.'
 return <div className="ks-queue">
   <div className={'ks-hero'+(done?' ks-outcome':'')}>
     <div>
       <small><ShieldCheck size={15}/> {done?'YOUR DECISIONS':'SIMULATED ROBOT DEMONSTRATIONS'}</small>
       <h2>{done?'Review complete':sameTask&&passed===total?cap(task.object)+' finishes in '+task.bin+' every time.':'Which takes belong in the dataset?'}</h2>
       {done?<><strong className="ks-totals">{accepted} accepted · {excluded} excluded</strong>
        <p>{hiddenSummary} {optional>0&&'You also excluded '+optional+' eligible '+(optional===1?'take.':'takes.')}</p>
        <p className="ks-note">These decisions apply only to this sample.</p>
       </>:<>
        <p>{hidden.length?('Motion checks put '+hidden.length+' of '+total+' takes on hold. '):''}Inspect the incident, compare the final frame and decide which demonstrations to keep.</p>
        {next?<button className="kw-focus" disabled={busy} onClick={()=>open(next.id)}>Inspect next take <ArrowRight/></button>:
         <button className="kw-focus" disabled={busy} onClick={refresh}><RefreshCw/> Refresh claims</button>}
       </>}
     </div>
     <Comparison rows={rows}/>
   </div>
   <section className="panel ks-list" aria-label="Sample queue">
    <div className="kw-line ks-list-head">
     <h3>{done?'Decision summary':'Review queue'}</h3>
     {sameTask&&<TaskLine task={task}/>}
    </div>
    {rows.map((item,i)=>{
     const info=observation(item)
     const claim=activeClaim(item,now)
     const state=!pending(item)?cap(item.review):claim?.userId===snapshot.user.id?'Resume':claim?'Claimed':'Inspect'
     return <button className="ks-case" key={item.id} disabled={busy} onClick={()=>open(item.id)}>
       <span className="ks-id">Take {number(i)}</span>
       <span className="ks-description">
        <strong>{info.title}</strong>
        <span>{!sameTask?cap(item.task.object)+' → '+item.task.bin+' · ':''}{pending(item)?info.action:info.finding}</span>
       </span>
       <span className={'ks-badge'+(item.hold?' ks-hold':'')}>{item.hold?<TriangleAlert/>:<Check/>}{item.hold?'On hold':'Eligible'}</span>
       <span className="ks-action">{state}<ChevronRight/></span>
     </button>
    })}
   </section>
   <div className="kw-line ks-foot">
     <p>Practice decisions expire with this session and stay out of releases.</p>
     <button className="sub" disabled={busy} onClick={refresh}><RefreshCw/> Refresh sample</button>
   </div>
 </div>
}

export function SampleReview({initial,leave}:Props){
 const [snapshot,update]=useState(initial)
 const [record,show]=useState<Detail>()
 const [label,work]=useState('')
 const [failure,fail]=useState('')
 const [message,say]=useState('')
 const [confirm,ask]=useState(false)
 const [now,tick]=useState(()=>Date.now())
 const mounted=useRef(false),ended=useRef(false),locked=useRef(false)
 const top=useRef<HTMLDivElement>(null)
 const exit=useRef(leave)
 exit.current=leave
 const expires=Date.parse(snapshot.expires)
 const seconds=Math.max(0,Math.ceil((expires-now)/1000))
 const busy=!!label
 const rows=[...snapshot.items].sort((a,b)=>order(a)-order(b)||a.id.localeCompare(b.id))
 const done=rows.filter(x=>!pending(x)).length
 function finish(text?:string){
  if(!mounted.current||ended.current)return
  ended.current=true
  exit.current(text)
 }
 useEffect(()=>{
  mounted.current=true
  function check(){
   const value=Date.now()
   if(!Number.isFinite(expires)||value>=expires)finish(expired)
   else tick(value)
  }
  check()
  const timer=setInterval(check,1000)
  document.addEventListener('visibilitychange',check)
  return ()=>{mounted.current=false;clearInterval(timer);document.removeEventListener('visibilitychange',check)}
 },[expires])
 function startPage(){
  ask(false)
  if((top.current?.getBoundingClientRect().top??0)<0)top.current?.scrollIntoView({block:'start'})
 }
 const job:Run=(text,action)=>{
  if(locked.current||ended.current)return
  if(Date.now()>=expires){finish(expired);return}
  locked.current=true
  work(text);fail('');say('');ask(false)
  void action().catch((error:unknown)=>{
   if(!mounted.current||ended.current)return
   if(error instanceof TeamError&&error.status===401){finish(expired);return}
   fail(error instanceof Error?error.message:'Could not update this sample. Refresh and try again.')
   startPage()
  }).finally(()=>{
   locked.current=false
   if(mounted.current&&!ended.current)work('')
  })
 }
 function commit(next:SampleSnapshot,current?:Detail){
  if(!mounted.current||ended.current)return
  if(Date.parse(next.expires)<=Date.now()){finish(expired);return}
  const item=current&&next.items.find(x=>x.id===current.item.id)
  update(next)
  show(current&&item?{...current,item}:undefined)
 }
 function refresh(){
  job('Refreshing sample',async()=>commit(await sample('status'),record))
 }
 function open(id:string){
  job('Opening motion evidence',async()=>{
   const detail=await sample('open',{id})
   if(!mounted.current||ended.current)return
   if(detail.item.id!==id||detail.item.projectId!==snapshot.project.id||!detail.item.simulated)
    throw Error('This take is outside the sample. Refresh the sample to continue.')
   update({...snapshot,items:snapshot.items.map(x=>x.id===id?detail.item:x)})
   show(detail);startPage()
  })
 }
 function act(action:Action){
  if(!record)return
  const {id,version}=record.item
  const position=rows.findIndex(x=>x.id===id)
  if(action==='claim'||action==='release'){
   job(action==='claim'?'Claiming take':'Returning take',async()=>{
    const next=action==='claim'?await sample('claim',{id,version}):await sample('release',{id,version})
    commit(next,record)
   })
  }else{
   job('Recording decision',async()=>{
    const next=await sample('decide',{id,version,verdict:action})
    if(!mounted.current||ended.current)return
    commit(next)
    const item=next.items.find(x=>x.id===id)
    if(item&&!pending(item)&&next.items.some(pending))
     say('Take '+number(position)+' '+item.review+'. '+observation(item).finding)
    startPage()
   })
  }
 }
 function reset(){
  job('Resetting sample',async()=>{
   commit(await sample('reset'))
   say('Sample reset. All takes are available for review.');startPage()
  })
 }
 function logout(){
  job('Closing sample',async()=>{
   try{await sample('logout');finish()}
   catch(e){
    if(e instanceof TeamError&&e.status===401)finish(expired)
    else finish('Sample closed here. The station could not confirm sign-out. The sample expires automatically.')
   }
  })
 }
 return <div ref={top} className="ksample">
  <div className="kw-line ks-header">
   <div className="kw-actions">
    <h1>Sample review</h1>
    <span className="ks-progress" role="status">{done} of {rows.length} reviewed</span>
   </div>
   <div className="kw-actions">
    <span className={'ks-clock'+(seconds<120?' ks-urgent':'')} role="timer">
      <Clock3 size={14}/> {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')} left
    </span>
    <button className="sub" disabled={busy} aria-expanded={confirm} onClick={()=>ask(!confirm)}><RotateCcw/> Reset sample</button>
    <button className="secondary" disabled={busy} onClick={logout}><LogOut/> Exit sample</button>
   </div>
  </div>
  {confirm&&<div className="kw-line ks-reset">
   <p>Clear the decisions and claims in this sample? The session timer keeps running.</p>
   <div className="kw-actions">
    <button className="secondary kw-danger" onClick={reset} disabled={busy}>Confirm reset</button>
    <button className="sub" onClick={()=>ask(false)}>Cancel</button>
   </div>
  </div>}
  {busy&&<div className="kw-busy" role="status"><RefreshCw size={14}/> {label}…</div>}
  {failure&&<div className="kw-line ks-error" role="alert">
    <span>{failure}</span>
    <div className="kw-actions">
      <button className="secondary" disabled={busy} onClick={refresh}>Refresh</button>
      <button className="icon" aria-label="Dismiss sample error" onClick={()=>fail('')}><X/></button>
    </div>
  </div>}
  {message&&<div className="kw-success" role="status">{message}</div>}
  {record?<ReviewDetail key={record.item.id} sample={true} record={record} user={snapshot.user} events={snapshot.events}
     job={job} busy={busy} act={act} refresh={refresh} back={()=>{show(undefined);fail('');startPage()}}/>:
   <Queue rows={rows} snapshot={snapshot} open={open} busy={busy} now={now} refresh={refresh}/>}
 </div>
}

export default SampleReview
