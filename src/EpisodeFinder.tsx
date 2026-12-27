import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,ChevronRight,ListFilter,Search,X} from 'lucide-react'
import {robotChannels} from './recordingLayout.ts'
import {issueRow,names,series,scale,type Dataset} from './desk.ts'
import {waitForVideo} from './cropEvidence.ts'
import {digest} from './fileDigest.ts'
import {flagReasons} from './labelFlags.ts'
import {counts,labelPin,repeatPin,reviewWork,stageFilter,stages,type Stage,type WorkItem} from './reviewQueue.ts'
import './episodeFinder.css'

const number=(n:number)=>n.toLocaleString('en-US')
const id=(n:number)=>String(n).padStart(2,'0')
const titles={all:'All',ready:'Ready',attention:'Needs attention',finished:'Reviewed',repeats:'Repeated wrist'}
type Scope=Stage|'all'|'repeats'
type Props={data:Dataset,semantic:boolean,filter:string,count:number,onToggle:(active:boolean)=>void,
 open:(n:number,scope:Stage|'repeats',pin?:{camera:number,frame:number})=>void}

function describe(data:Dataset,semantic:boolean,item:WorkItem,repeated:boolean){
 const {n,state}=item
 const ep=data.report.episodes[n],clip=data.field?.pack.episodes[n]
 const check=data.checks[item.id],flag=check?.flag
 const label=semantic?data.field?.annotations?.labels[n]:undefined
 const issue=ep.issues[0]
 const repeat=label?repeatPin(data,n):undefined
 const pin=repeated&&repeat?repeat:label?labelPin(data,n):undefined
 const frame=pin?.frame??ep.samples[issueRow(ep,issue)].frame
 const kind=label?.proposed.kind
 const event=label?.events.find(e=>e.frame===pin?.frame)
 const task=label?.proposed.instruction||undefined
 const position=pin?.frame??issueRow(ep,issue)
 const move=event&&state==='ready'?(item.recovery?'Return ':'Place ')+event.color+
  (event.color==='red'&&clip?.task.includes('cylinder')?' cylinder':' cube')+' · F'+event.frame:undefined
 const type=state==='ready'?item.recovery?'Recovery':label?'Transfer':ep.issues.length?'Inspect motion':'Check motion':
  state==='kept'?semantic?'Confirmed':'Kept':state==='excluded'?'Excluded':
  state==='flagged'?'Flagged':state==='linked'?'Linked hold':state==='integrity'?'Data hold':'Withheld'
 const reason=state==='flagged'&&flag?flagReasons[flag.reason]:
  state==='linked'?'Waiting for episode '+id(item.waitingFor!):
  state==='withheld'?label?.flags.join(' · ')||'No supported label':
  semantic&&task?task:issue?names[issue.kind]:task||clip?.task||'No motion issues detected'
 const hint=repeated&&repeat?'Repeated wrist · F'+repeat.frame:item.blocks?'Blocks episode '+id(item.blocks.id)+' · '+number(item.blocks.rows)+' rows':
  item.paused?'Confirmation paused':state==='ready'&&semantic&&check?.decision==='keep'?'Motion kept · label pending':
  state==='linked'?'Review the earlier grip':move
 const searchable=[type,reason,hint,task,repeat?'repeated wrist image F'+repeat.frame:undefined,clip?.task,clip?.source,clip?.part,kind,check?.note,flag?.comment,flag?.suggestion,
  'episode '+item.id,'F'+frame,move,...ep.issues.map(i=>names[i.kind]),...(label?.flags??[])].filter(Boolean).join(' ').toLowerCase()
 return {...item,type,frame,pin,position,reason,hint,searchable,task,event,repeat,
  target:repeated&&repeat?'repeats' as const:item.stage}
}
type Entry=ReturnType<typeof describe>

type Proof=Pick<Entry,'n'|'pin'|'position'|'frame'>
function Still({data,entry}:{data:Dataset,entry:Proof}){
 const video=useRef<HTMLVideoElement>(null)
 const field=data.field!,camera=entry.pin?.camera??0
 const cam=field.pack.episodes[entry.n].cameras[camera]
 const [status,set]=useState('Checking frame…')
 useEffect(()=>{
  const v=video.current!,controller=new AbortController(),signal=controller.signal
  let url:string|undefined
  async function read(){
   const file=field.files?.get(cam.file)
   if(!file&&(!field.key||field.files))throw Error()
   const response=file?undefined:await fetch('/assets/'+cam.file,{signal,mode:'same-origin',redirect:'error'})
   if(response&&!response.ok)throw Error()
   const bytes=await (file??response!).arrayBuffer()
   if(await digest(bytes)!==cam.sha256)throw Error()
   signal.throwIfAborted()
   url=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}))
   const loaded=waitForVideo(v,signal,entry.frame,field.pack.fps)
   v.src=url
   await loaded
   if(!signal.aborted)set('')
  }
  const timer=setTimeout(()=>void read().catch(()=>{if(!signal.aborted)set('Could not verify this camera frame.')}),110)
  return ()=>{clearTimeout(timer);controller.abort();v.removeAttribute('src');v.load();if(url)URL.revokeObjectURL(url)}
 },[cam,entry.frame,field])
 return <div className="eq-still">
  <video ref={video} playsInline muted aria-label="Selected camera frame" style={{visibility:status?'hidden':'visible'}}/>
  {status?<span role="status">{status}</span>:<b>{field.pack.cameras[camera]} · F{entry.frame}</b>}
 </div>
}

export function EpisodeProof({data,entry,semantic}:{data:Dataset,entry:Proof,semantic:boolean}){
 const ep=data.report.episodes[entry.n],issue=ep.issues[0]
 const axis=semantic&&data.field?robotChannels(data.field.pack).gripperState:
  issue?.source==='action'&&ep.actionByState&&issue.axis!=null?Math.max(0,ep.actionByState.indexOf(issue.axis)):issue?.axis??0
 const trace=useMemo(()=>series(ep,axis),[ep,axis])
 const at=scale(ep).fraction(entry.position)*1000
 const [command,state]=trace.values[entry.position]
 const fmt=(n:number|null)=>n==null?'—':Math.abs(n)>9999?n.toExponential(1):Number(n.toFixed(3)).toString()
 return <>
   {data.field&&<Still key={entry.n+':'+entry.pin?.camera+':'+entry.frame} data={data} entry={entry}/>}
   <div className={'eq-signal'+(data.field?' eq-compact':'')}>
    <div><span>{semantic?'Gripper':'Axis '+axis} · F{entry.frame}</span><span>Action {fmt(command)}</span><span>State {fmt(state)}</span></div>
    <svg viewBox="0 0 1000 106" preserveAspectRatio="none" aria-label={'Axis '+axis+' commands and observations'}>
     <line x1={at} x2={at} y1="0" y2="106" stroke="#8a919a" strokeDasharray="4 3" vectorEffect="non-scaling-stroke"/>
     <path d={trace.a} stroke="currentColor" vectorEffect="non-scaling-stroke"/>
     <path d={trace.s} stroke="#2673b5" vectorEffect="non-scaling-stroke"/>
    </svg>
   </div>
 </>
}

function Details({data,entry,open,back,semantic}:Pick<Props,'data'|'semantic'|'open'>&{entry:Entry,back:()=>void}){
 const check=data.checks[entry.id],flag=check?.flag,ep=data.report.episodes[entry.n]
 const issue=ep.issues[0]
 const source=entry.waitingFor===undefined?-1:data.report.episodes.findIndex(x=>x.episodeIndex===entry.waitingFor)
 return <div className="eq-detail">
  <div className="eq-info">
   <button className="eq-back" onClick={back}><ArrowLeft/>Results</button>
   <div className="eq-eyebrow"><b>Episode {id(entry.id)}</b><span>{number(entry.rows)} rows</span></div>
   <EpisodeProof data={data} entry={entry} semantic={semantic}/>
   {entry.hint&&<strong>{entry.hint}{entry.event&&entry.state==='ready'?' · '+(entry.event.open-entry.event.close)+' grip rows':''}</strong>}
   <p>{entry.reason}</p>
   {semantic&&entry.task&&entry.task!==entry.reason&&<p>Proposal · {entry.task}</p>}
   {!semantic&&issue&&<p>{issue.message}</p>}
   {flag?.comment&&<p>Flag · {flag.comment}</p>}
   {flag?.suggestion&&<p>Suggestion · {flag.suggestion}</p>}
   {check?.note&&<p>Note · {check.note}</p>}
   {source>=0&&<button className="eq-related" onClick={()=>open(source,'attention',labelPin(data,source))}>Inspect flag in episode {id(entry.waitingFor!)} <ArrowRight/></button>}
  </div>
  <div className="eq-action">
   <button onClick={()=>open(entry.n,entry.target,entry.pin)}>Open episode {id(entry.id)} <ArrowRight/></button>
   <span>Continues in {titles[entry.target]} · {semantic?'Training labels':'Motion audit'}</span>
  </div>
 </div>
}

function Finder({data,semantic,filter,open,close}:Omit<Props,'count'>&{close:()=>void}){
 const [scope,choose]=useState<Scope>(stageFilter(filter)||filter==='repeats'?filter:'all')
 const [search,edit]=useState(''),[selection,select]=useState<number>(),[detail,show]=useState(false)
 const scroll=useRef<HTMLDivElement>(null)
 const repeated=scope==='repeats'
 const entries=useMemo(()=>reviewWork(data,semantic).map(item=>describe(data,semantic,item,repeated)),[data,semantic,repeated])
 const repeatCount=entries.filter(x=>x.repeat).length
 const summary=counts(entries)
 const terms=search.trim().toLowerCase().split(/\s+/).filter(Boolean)
 const results=entries.filter(item=>(repeated?!!item.repeat:scope==='all'||item.stage===scope)&&terms.every(word=>
  /^#?\d+$/.test(word)?item.id===Number(word.replace('#','')):item.searchable.includes(word)))
 const current=results.find(e=>e.id===selection)??results[0]
 const total=results.reduce((n,x)=>n+x.rows,0)
 function reset(){select(undefined);show(false);scroll.current?.scrollTo(0,0)}
 function move(direction:number){
  const next=results[results.indexOf(current)+direction]
  if(next)select(next.id)
 }
 useEffect(()=>{
  scroll.current?.querySelector('button[aria-pressed=true]')?.scrollIntoView({block:'nearest'})
 },[current?.id,detail])
 return <section className="eq-body" data-preview={detail&&!!current} onKeyDown={e=>{
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();move(e.key==='ArrowDown'?1:-1)}
 }}>
  <div className="eq-heading">
   <div><h2 id="eq-title">Review queue</h2><p>{data.name} · {data.report.episodeCount} episodes</p></div>
   <button onClick={close} aria-label="Close review queue"><X/></button>
  </div>
  <div className="eq-controls">
   <div className="eq-tabs">{(['all',...stages] as const).map(s=>
    <button key={s} aria-pressed={scope===s} onClick={()=>{choose(s);reset()}}>{titles[s]} <span>{s==='all'?entries.length:summary[s]}</span></button>)}
    {!!repeatCount&&<button aria-pressed={repeated} onClick={()=>{choose('repeats');reset()}}>Repeated wrist <span>{repeatCount}</span></button>}</div>
   <label><Search/><input type="search" aria-label="Find episodes" value={search} placeholder="Episode, task, issue or note"
    onChange={e=>{edit(e.target.value);reset()}}
    onKeyDown={e=>{if(e.key==='Enter'&&current){e.preventDefault();open(current.n,current.target,current.pin)}}}/></label>
  </div>
  <div className="eq-description"><span>{results.length} {results.length===1?'episode':'episodes'} · {number(total)} rows</span>
   <span>{repeated?'Selected grip image matches the previous source frame':scope==='ready'?(semantic?'Recoveries first · awaiting label confirmation':'Awaiting motion review'):
    scope==='finished'?'Kept and excluded decisions':scope==='attention'?'Disputed grips first · excluded from this split':'Disputes and holds first · then ready work'}</span></div>
  {current?<div className="eq-grid">
   <div className="eq-list" ref={scroll} aria-label="Matching episodes">
    {results.map(entry=><button key={entry.id} aria-pressed={entry===current} data-stage={entry.stage}
     onClick={()=>{select(entry.id);show(true)}}>
     <span className="eq-id">{id(entry.id)}</span>
     <span className="eq-copy"><strong>{entry.type}</strong><span>{entry.hint??entry.reason}</span></span>
     <span className="eq-rows">{number(entry.rows)} rows</span>
     <ChevronRight/>
    </button>)}
   </div>
   <Details {...{data,semantic,open}} entry={current} key={current.id} back={()=>show(false)}/>
  </div>:<div className="eq-empty"><h3>{search?'No matching episodes':scope==='ready'?'No episodes ready for review':scope==='attention'?'No outstanding holds or flags':'No reviewed episodes'}</h3>
   <button onClick={()=>{edit('');choose('all');reset()}}>View all episodes</button></div>}
 </section>
}

export function EpisodeFinder(props:Props){
 const dialog=useRef<HTMLDialogElement>(null)
 const [active,activate]=useState(false)
 const close=()=>dialog.current?.close()
 useEffect(()=>{if(active)dialog.current?.showModal()},[active])
 return <>
  <button className="eq-launch" aria-haspopup="dialog" aria-label="Open review queue" onClick={()=>{
   activate(true);props.onToggle(true)
  }}><ListFilter/>{props.data.field&&props.count?'Queue':'Review queue'}<span>{props.count}</span></button>
  <dialog aria-labelledby="eq-title" className="eq-dialog" ref={dialog} onClose={()=>{activate(false);props.onToggle(false)}}>
   {active&&<Finder {...props} close={close} open={(...args)=>{close();props.open(...args)}}/>}
  </dialog>
 </>
}
