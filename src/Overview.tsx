import {useMemo,useRef,useState} from 'react'
import {ArrowRight,ArrowUpRight,FileUp} from 'lucide-react'
import type {QueueEntry} from './storage.ts'
import {scopeOf,primaryCause,causes} from './insights.ts'
import {time,cap} from './domain.ts'
import {triage} from './batch.ts'
import {shortId} from './view.tsx'

type Props={
 takes:QueueEntry[],select:(t:QueueEntry)=>void,
 pick:(route:'Review'|'Replay'|'Trajectories'|'Recorder'|'Capture')=>void,
 go:(file:File,kind:'Capture'|'Trajectories')=>void
}

function Trace({row}:{row:QueueEntry}){
 const max=row.samples.at(-1)?.t||1
 return <svg width="120" height="25" viewBox="0 0 120 25" aria-hidden="true">
  {(['red','green'] as const).map((k,i)=>{
   let pen=false
   const d=row.samples.map(s=>{
    const point=s[k]
    if(!point){pen=false;return ''}
    const op=pen?'L':'M'
    pen=true
    return op+(s.t*119/max).toFixed(1)+' '+(24-23*point.x).toFixed(1)
   }).join(' ')
   return <path key={k} fill="none" d={d} stroke={i?'#929292':'currentColor'} strokeWidth="1.4"/>
  })}
 </svg>
}

export function Overview({takes,pick,select,go}:Props){
 const chooser=useRef<HTMLInputElement>(null)
 const [drag,hover]=useState(false)
 const [issue,warn]=useState('')
 const [group,setGroup]=useState<'recorded'|'simulated'>()
 const [pending,filter]=useState(false)
 const recordings=useMemo(()=>takes.filter(x=>scopeOf(x)==='recorded'),[takes])
 const simulated=useMemo(()=>takes.filter(x=>scopeOf(x)==='simulated'),[takes])
 const real=group?group==='recorded':recordings.length>0||!simulated.length
 const all=real?recordings:simulated
 const waiting=all.filter(r=>r.review==='pending')
 const rows=(pending?waiting:all).slice().sort((a,b)=>b.created.localeCompare(a.created))
 function inspect(files:FileList|null){
  if(!files?.length)return
  if(files.length>1){warn('Choose one file here. For several videos, use Capture → Batch videos.');return}
  const file=files[0]
  if(!file.size){warn('That file is empty. Choose a recording or a robot action log.');return}
  if(/\.(jsonl|ndjson|csv)$/i.test(file.name))return go(file,'Trajectories')
  if(file.type.startsWith('video/')||/\.(webm|mp4|mov|m4v)$/i.test(file.name))return go(file,'Capture')
  warn('Choose a JSONL or CSV robot log, or a video in MP4, MOV or WebM format.')
 }
 return <div className="desk">
  <div className="intake">
   <div>
    <button className={'intake-drop'+(drag?' over':'')} onClick={()=>chooser.current?.click()}
     onDragOver={e=>{e.preventDefault();hover(true)}}
     onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))hover(false)}}
     onDrop={e=>{e.preventDefault();hover(false);inspect(e.dataTransfer.files)}}>
     <FileUp strokeWidth={1.25}/>
     <b>Drop a trajectory or video here</b>
     <span>JSONL, CSV, MP4, MOV or WebM</span>
     <strong>Choose file <ArrowUpRight/></strong>
    </button>
    <input type="file" hidden ref={chooser} aria-label="Station input" accept=".csv,.jsonl,.ndjson,.mp4,.webm,.mov,.m4v,video/*" onChange={e=>{inspect(e.target.files);e.target.value=''}}/>
    {issue&&<p className="warning" role="alert">{issue}</p>}
   </div>
   <div className="desk-actions">
    <small>Tools</small>
    <button onClick={()=>pick('Trajectories')}><span>Audit a robot log<em>Find gaps, jumps and repeated actions</em></span><ArrowUpRight/></button>
    <button onClick={()=>pick('Capture')}><span>Inspect a transfer<em>Check a camera feed or video against a task</em></span><ArrowUpRight/></button>
    <button onClick={()=>pick('Recorder')}><span>Align a robot episode<em>Map motion to the recorder clock</em></span><ArrowUpRight/></button>
   </div>
  </div>
  <p className="desk-note">Logs and video frames are processed on this device. Logs stay in this tab. Captured takes are saved in this browser.</p>
  <div className="desk-title"><h2>Recent demonstrations</h2>
    <div className="desk-scope">
     <button aria-pressed={real} onClick={()=>{setGroup('recorded');filter(false)}}>Recordings · {recordings.length}</button>
     <button aria-pressed={!real} onClick={()=>{setGroup('simulated');filter(false)}}>Simulations · {simulated.length}</button>
    </div>
  </div>
  {all.length?<div className="desk-queue">
    <div className="desk-stats"><button aria-pressed={pending} onClick={()=>filter(!pending)}>{waiting.length} pending</button>
     <span>{waiting.filter(x=>triage(x)==='hold').length} on hold</span>
     <span>{all.filter(x=>x.review==='accepted').length} accepted</span>
     <span>{all.filter(x=>x.review==='excluded').length} excluded</span>
    </div>
    <div className="desk-columns"><span>Take</span><span>Instruction</span><span>Horizontal motion</span><span>Duration</span><span>Review</span><span/></div>
    {rows.slice(0,6).map(t=>{
     const cause=primaryCause(t)
     const status=t.review!=='pending'?cap(t.review):triage(t)==='hold'?cause?causes[cause][0]:'On hold':triage(t)==='inspect'?'Inspect':'Pending'
     return <button key={t.id} className="desk-row" onClick={()=>select(t)}>
      <span>{shortId(t)} <small>{t.origin==='test'||t.origin==='fixture'?'Simulated':cap(t.origin)}</small></span>
      <span>{cap(t.command.task.object)} → {cap(t.command.task.bin)}</span>
      <Trace row={t}/><span>{time(t.samples.at(-1)?.t||0)}</span>
      <span className={triage(t)==='hold'&&t.review==='pending'?'needs-check':''}>{status}</span>
      <ArrowRight/>
     </button>
    })}
    {!rows.length&&<p>No pending decisions in this selection.</p>}
    <button className="desk-next" onClick={()=>pick('Review')}>Open full queue <ArrowRight/></button>
  </div>:<div className="desk-empty">
   <p>{real?'Your recorded takes will appear here after capture.':'Save a simulated replay to inspect it in your queue.'}</p>
   <a href="/?sample">Try a sample review <ArrowRight/></a>
  </div>}
 </div>
}
