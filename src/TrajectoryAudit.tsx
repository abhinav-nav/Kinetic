import React,{useEffect,useMemo,useRef,useState} from 'react'
import {auditTrajectory,trajectoryDemo,trajectoryIssuesCsv,trajectoryLimits,type TrajectoryEpisode as Episode,type TrajectoryIssue as Issue,type TrajectoryReport as Report} from './trajectoryAudit.ts'
import './trajectoryAudit.css'

type Data={name:string,example:boolean,report:Report,revision:number}
function exampleRoute(){return new URLSearchParams(location.search).get('example')==='1'}
function clearExample(){
 if(exampleRoute())history.replaceState(null,'','/?station=trajectories')
}
const count=(n:number)=>n.toLocaleString('en-US')
const quantity=(n:number,label:string)=>count(n)+' '+label+(n===1?'':'s')
const number=(n:number)=>Number(n.toPrecision(6)).toString()
const seconds=(n:number)=>number(n)+' s'
const title=(kind:string)=>kind[0].toUpperCase()+kind.slice(1).replaceAll('_',' ')
const frames=(i:Issue)=>i.startFrame===i.endFrame?'Frame '+i.startFrame:'Frames '+i.startFrame+'–'+i.endFrame
const guidance:Record<string,string>={
 rotation_step:'Compare the tool orientation before and after this step against the intended trajectory.',
 rotation_wrap:'Compare the orientation change on SO(3) against the scalar log before removing a frame.',
 idle_edge:'Verify the dwell against the task before shortening an episode.',
 missing_frames:'Check the recorder for dropped rows. Recover the original samples before using this segment.',
 frame_order:'Check for duplicate IDs and merged logs. Verify the original recording order before sorting.',
 time_order:'Check for clock resets or merged sessions. Verify timestamp units and recording order.',
 timing_gap:'Compare the interval with the configured control period and recorder timestamps.',
 invalid_vector:'Check the source row and channel mapping. Recover missing values from the original log.',
 width_change:'Verify the controller configuration and schema at this boundary.',
 stuck_action:'Compare with the intended dwell and state trace. A deliberate hold can repeat commands.',
 action_jump:'Check setpoint changes, unit conversions and control mode transitions.',
 state_jump:'Inspect sensor resets, angle wrapping and changes in coordinate frame.'
}
function download(body:string,name:string,type:string){
 const url=URL.createObjectURL(new Blob([body],{type}))
 const a=document.createElement('a')
 a.href=url;a.download=name;document.body.appendChild(a)
 try{a.click()}finally{a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000)}
}
function trace(ep:Episode,channel:string){
 const [source,axis]=channel.split('.')
 const values=ep.samples.map(row=>(source==='action'?row.action:row.state)?.[Number(axis)]??null)
 const ordered=ep.samples.every((r,i,a)=>!i||r.frame>a[i-1].frame)
 const positions=ep.samples.map((r,i)=>ordered?r.frame:i)
 const low=positions[0],high=positions.at(-1)!
 const x=(p:number)=>high===low?500:1000*(p-low)/(high-low)
 let min=Infinity,max=-Infinity,valid=0
 for(const v of values)if(v!==null){min=Math.min(min,v);max=Math.max(max,v);valid++}
 if(!valid){min=0;max=1}
 const scale=Math.max(Math.abs(max),Math.abs(min))||1
 const span=max/scale-min/scale
 const y=(v:number)=>span===0?120:222-204*(v/scale-min/scale)/span
 let path=''
 values.forEach((v,i)=>{
  if(v===null)return
  const connected=i>0&&values[i-1]!==null&&ep.samples[i].frame===ep.samples[i-1].frame+1&&ep.samples[i].time>ep.samples[i-1].time
  path+=(connected?'L':'M')+x(positions[i]).toFixed(2)+' '+y(v).toFixed(2)+(connected?'':'h0.01')
 })
 return {values,positions,ordered,x,y,min,max,valid,path}
}
function nearest(xs:number[],target:number){
 let a=0,b=xs.length-1
 while(a<b){const m=Math.floor((a+b)/2);if(xs[m]<target)a=m+1;else b=m}
 return a&&target-xs[a-1]<=xs[a]-target?a-1:a
}
function focusRow(ep:Episode,issue?:Issue){
 if(!issue)return 0
 if(issue.kind==='missing_frames'){
  // Missing rows have no measurement. Seek to the first recorded row after the gap.
  const next=ep.samples.findIndex(r=>r.frame===issue.endFrame+1&&r.time===issue.endSec)
  if(next>=0)return next
 }
 const exact=ep.samples.findIndex(r=>r.frame===issue.startFrame&&r.time===issue.startSec)
 if(exact>=0)return exact
 const after=ep.samples.findIndex(r=>r.frame>=issue.startFrame)
 return after<0?ep.samples.length-1:after
}
function channelFor(ep:Episode,issue?:Issue){
 const state=issue?.source==='state'||issue?.kind==='state_jump'||(!issue?.source&&!ep.actionWidth&&ep.stateWidth)
 return (state?'state.':'action.')+(issue?.axis??0)
}
function Plot({ep,channel,issue,row,seek}:{ep:Episode,channel:string,issue?:Issue,row:number,seek:(n:number)=>void}){
 const t=useMemo(()=>trace(ep,channel),[ep,channel])
 const {positions:p,x,y,values}=t
 const first=p[0],last=p.at(-1)!,v=values[row]
 const start=issue?(t.ordered?issue.startFrame:focusRow(ep,issue)):0
 const end=issue?(t.ordered?issue.endFrame:issue.kind==='missing_frames'?Math.max(0,start-1):
  Math.max(start,ep.samples.findIndex((r,i)=>i>=start&&r.time===issue.endSec&&r.frame===issue.endFrame))):0
 const a=x(Math.min(start,end)),b=x(Math.max(start,end))
 const sample=ep.samples[row]
 return <>
  <div className="kta-key"><span>{channel} · native units</span>{issue&&<span>{frames(issue)}</span>}<span>{count(t.valid)} / {count(values.length)} valid</span></div>
  <div className="kta-plot">
   <div className="kta-scale">{!t.valid?'—':t.min===t.max?<span>{number(t.max)}</span>:<><span>{number(t.max)}</span><span>{number(t.min)}</span></>}</div>
   <div>
    <svg className="kta-chart" viewBox="0 0 1000 240" preserveAspectRatio="none" role="img"
     aria-label={channel+' over '+(t.ordered?'frame index':'row index')+'. '+(issue?frames(issue)+' highlighted. ':'')+'Use Inspect frame to read each value.'}
     onClick={event=>{
      const box=event.currentTarget.getBoundingClientRect()
      seek(nearest(p,first+(last-first)*(event.clientX-box.left)/box.width))
     }}>
      {[18,69,120,171,222].map(n=><path key={n} d={'M0 '+n+'h1000'} stroke="#dedede"/>)}
      {[0,250,500,750,1000].map(n=><path key={n} d={'M'+n+' 0v240'} stroke="#e8e8e8"/>)}
      {issue&&<g fill="#d54220">
       <rect x={a-2} width={Math.max(4,b-a+4)} height={240} opacity=".13"/>
       <path d={'M'+a+' 0v240M'+b+' 0v240'} stroke="#d54220" strokeDasharray="4 3" vectorEffect="non-scaling-stroke"/>
      </g>}
      <path d={t.path} stroke="#111" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" vectorEffect="non-scaling-stroke"/>
      <path d={'M'+x(p[row])+' 0v240'} stroke="#111" strokeWidth="1" vectorEffect="non-scaling-stroke"/>
    </svg>
    {v!==null&&<i className="kta-probe" style={{left:x(p[row])/10+'%',top:y(v)/2.4+'%'}}/>}
   </div>
  </div>
  <div className="kta-ticks"><span>{first}</span><span>{t.ordered?'Frame index':'Row index · frames out of order'}</span><span>{last}</span></div>
  <div className="kta-reader">
   <div><b>Frame {sample.frame}</b><span>{sample.time} s</span><span>{channel} = {v??'unavailable'}</span>
    {sample.taskIndex!==undefined&&<span>Task {sample.taskIndex}</span>}</div>
   <div><button aria-label="Previous frame" disabled={!row} onClick={()=>seek(row-1)}>−</button>
    <input aria-label="Inspect frame" type="range" min={0} max={p.length-1} value={row} aria-valuetext={'Frame '+sample.frame+' · '+seconds(sample.time)+' · '+(v??'unavailable')} onChange={e=>seek(Number(e.target.value))}/>
    <button aria-label="Next frame" disabled={row===p.length-1} onClick={()=>seek(row+1)}>+</button></div>
  </div>
 </>
}
function Inspector({ep}:{ep:Episode}){
 const [index,select]=useState(0),issue=ep.issues[index]
 const [row,seek]=useState(()=>focusRow(ep,issue))
 const [channel,setChannel]=useState(()=>channelFor(ep,issue))
 // Preserve access to anomalous axes even if they exceed the modal width.
 const widths=useMemo(()=>ep.samples.reduce((prev,sample)=>({
  action:Math.max(prev.action,sample.action.length),state:Math.max(prev.state,sample.state?.length??0)
 }),{action:1,state:ep.stateWidth===null?0:1}),[ep])
 function pick(n:number){
  select(n);seek(focusRow(ep,ep.issues[n]));setChannel(channelFor(ep,ep.issues[n]))
 }
 const start=Math.floor(index/6)*6
 return <div className="kta-inspect">
  <div className="kta-line">
   <h2>Episode {ep.episodeIndex}</h2>
   <label>Trace channel <select aria-label="Trace channel" value={channel} onChange={e=>setChannel(e.target.value)}>
    {(['action','state'] as const).map(k=>Array.from({length:widths[k]},(_,i)=>
     <option key={k+i} value={k+'.'+i}>{title(k)} [{i}]</option>))}
   </select></label>
  </div>
  <p className="kta-meta">{count(ep.frameCount)} samples · {seconds(ep.durationSec)} · {ep.fps?number(ep.fps)+' Hz ('+ep.cadence+')':'Cadence unavailable'} · {ep.actionWidth} action / {ep.stateWidth??0} state axes</p>
  <Plot ep={ep} channel={channel} issue={issue} row={row} seek={seek}/>
  <div className="kta-line kta-subhead"><h3>Findings · {count(ep.issues.length)}</h3>
   {ep.issues.length>1&&<div className="kta-actions">
    <button disabled={!index} onClick={()=>pick(index-1)}>Previous</button>
    {ep.issues.length>12?<label className="kta-skip">
     <input key={index} aria-label="Finding number" type="number" min={1} max={ep.issues.length} defaultValue={index+1}
      onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}
      onBlur={e=>{
       const n=e.target.valueAsNumber
       if(Number.isInteger(n)&&n>=1&&n<=ep.issues.length)pick(n-1)
       else e.target.value=String(index+1)
      }}/>
    </label>:<span>{count(index+1)} / {count(ep.issues.length)}</span>}
    <button disabled={index+1===ep.issues.length} onClick={()=>pick(index+1)}>Next</button>
   </div>}
  </div>
  {issue?<div className="kta-findings">
   <div>{ep.issues.slice(start,start+6).map((i,j)=>
    <button key={start+j} className="kta-issue" aria-pressed={index===start+j} onClick={()=>pick(start+j)}>
     <strong>{title(i.kind)}</strong><span>{frames(i)}</span>
    </button>)}</div>
   <div className="kta-evidence" aria-live="polite">
    <b>{title(issue.severity)} · {frames(issue)}{issue.axis!==null?' · Axis '+issue.axis:''}</b>
    <span>{issue.kind==='missing_frames'?'Recorded bounds · ':''}{issue.startSec} s → {issue.endSec} s</span>
    <p>{issue.message}</p><p>{guidance[issue.kind]}</p>
   </div>
  </div>:<p>No findings in this episode. These checks cannot establish whether the robot completed the task.</p>}
  <details className="kta-scope">
   <summary>Check coverage{ep.frameCount<9?' · Short episode':''}{!ep.stateWidth?' · No usable state vector':''}</summary>
   <p>Frame order, timestamps and vector shape are checked in recording order. Clock gaps use the supplied rate or at least three consecutive-frame intervals to estimate cadence.</p>
   <p>Jump checks need eight connected steps per axis. A repeated action requires at least six samples over half a second and three state changes. An unflagged trace can still contain a bad demonstration.</p>
  </details>
 </div>
}
function Results({data}:{data:Data}){
 const {report}=data,{episodes}=report
 const [filter,setFilter]=useState('all')
 const [current,change]=useState(()=>episodes.find(e=>e.status==='hold')??episodes.find(e=>e.issues.length)??episodes[0])
 const filtered=episodes.filter(e=>filter==='all'||e.status===filter)
 const [notice,setNotice]=useState('')
 const list=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  const el=list.current,selected=el?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if(!selected||!el)return
  // Reveal the selected episode inside the rail without scrolling the page.
  const parent=el.getBoundingClientRect(),box=selected.getBoundingClientRect()
  if(box.top<parent.top)el.scrollTop+=box.top-parent.top
  else if(box.bottom>parent.bottom)el.scrollTop+=box.bottom-parent.bottom
  if(box.left<parent.left)el.scrollLeft+=box.left-parent.left
  else if(box.right>parent.right)el.scrollLeft+=box.right-parent.right
 },[current,filter])
 function save(csv:boolean){
  try{
   const name=report.synthetic?'kinetic-synthetic':'kinetic-trajectory'
   if(csv)download(trajectoryIssuesCsv(report),name+'-issues.csv','text/csv;charset=utf-8')
   else download(JSON.stringify({...report,episodes:episodes.map(({samples,...rest})=>rest)},null,2),name+'-report.json','application/json')
   setNotice('Download requested. Check your browser’s downloads.')
  }catch{setNotice('The download could not start. Check your browser settings and try again.')}
 }
 return <>
  <div className="kta-total">
   <div><strong>{quantity(report.episodeCount,'episode')}</strong><span>{quantity(report.frameCount,'row')} · {quantity(report.issues.length,'finding')}</span></div>
   <div className="kta-actions">{['all','hold','inspect','clean'].map(key=>{
    const matches=episodes.filter(e=>key==='all'||e.status===key)
    return <button key={key} disabled={!matches.length} aria-pressed={filter===key} onClick={()=>{setFilter(key);if(!matches.includes(current))change(matches[0])}}>
     {title(key)} {matches.length}</button>
   })}</div>
  </div>
  <div className="kta-body">
   <div>
   {filtered.length>6&&<label className="kta-jump">Jump to
    <select value={current.episodeIndex} onChange={e=>change(filtered.find(ep=>ep.episodeIndex===Number(e.target.value))!)}>
     {filtered.map(ep=><option key={ep.episodeIndex} value={ep.episodeIndex}>Episode {ep.episodeIndex}</option>)}
    </select>
   </label>}
   <div ref={list} className="kta-list" aria-label="Episodes" role="group">
    {filtered.map(e=><button key={e.episodeIndex} className="kta-episode" aria-pressed={current===e} onClick={()=>change(e)}>
     <strong>Episode {e.episodeIndex}</strong><b data-status={e.status}>{title(e.status)}</b>
     <span>{quantity(e.frameCount,'row')} · {quantity(e.issues.length,'finding')}</span>
    </button>)}
   </div>
   </div>
   <Inspector key={current.episodeIndex} ep={current}/>
  </div>
  <div className="kta-export kta-line">
   <div><h3>Review handoff</h3><p>Episode report (JSON) or finding intervals (CSV). Both omit raw traces and the filename.</p></div>
   <div className="kta-actions"><button className="kta-black" onClick={()=>save(false)}>Export report</button>
    <button onClick={()=>save(true)}>Export issues</button></div>
  </div>
  {notice&&<p role="status">{notice}</p>}
 </>
}

function Illustration(){
 return <figure className="kta-sketch" aria-label="Schematic of missing control samples">
  <figcaption>Action [0]<span>Illustration</span></figcaption>
  <svg viewBox="0 0 500 128" aria-hidden="true">
   <path d="M0 16H500 M0 64H500 M0 112H500 M1 0V128 M125 0V128 M250 0V128 M375 0V128 M499 0V128" stroke="#ddd" fill="none"/>
   <rect x="211" width="78" height="128" fill="#d54220" opacity=".1"/>
   <path d="M211 0V128 M289 0V128" stroke="#d54220" strokeDasharray="4 3"/>
   <path d="M0 102H26L42 98L58 105L72 94L86 96L100 72L112 62L126 41L141 34L156 22L171 26L187 18L201 22 M299 40L312 48L326 74L342 82L357 99L371 102L387 108L401 103L417 108L433 106L448 110L466 102L481 106L500 103" fill="none" stroke="currentColor" strokeWidth="2.3"/>
   <circle cx="201" cy="22" r="4"/><circle cx="299" cy="40" r="4"/>
   <text x="250" y="87" fill="#b33819" textAnchor="middle">GAP</text>
  </svg>
  <figcaption>Frame index<span>Missing samples</span></figcaption>
 </figure>
}
export default function TrajectoryAudit({initialFile,linked}:{initialFile?:File,linked?:{report:Report,name:string}}={}){
 const [data,setData]=useState<Data>(),[error,fail]=useState(''),[busy,wait]=useState(false)
 const [fps,rate]=useState(''),[drag,hover]=useState(false)
 const revision=useRef(0),file=useRef<HTMLInputElement>(null)
 async function load(source:File|null,expected:string){
  const token=++revision.current
  fail('');wait(true)
  try{
   if(source&&source.size>trajectoryLimits.maxBytes)throw Error('This file exceeds 8 MiB. Split it at episode boundaries and import one part at a time.')
   if(source&&!source.size)throw Error('This file is empty. Select a JSONL or CSV log.')
   const hz=source&&expected.trim()?Number(expected):undefined
   if(hz!==undefined&&(!Number.isFinite(hz)||hz<trajectoryLimits.minFps||hz>trajectoryLimits.maxFps))throw Error('Enter an expected FPS from 0.1 to 1000, or leave it blank.')
   const text=source?new TextDecoder('utf-8',{fatal:true}).decode(await source.arrayBuffer()):trajectoryDemo()
   if(token!==revision.current)return
   const report=auditTrajectory(text,hz===undefined?{}:{fps:hz})
   if(!report.episodes.length)throw Error('No episodes found in this file.')
   if(source)clearExample()
   setData({report,name:source?.name??'Synthetic example',example:!source,revision:token})
  }catch(e){
   if(token===revision.current)fail(e instanceof TypeError?'Use a UTF-8 text log in JSONL or CSV format.':e instanceof Error?e.message:'Could not open this file.')
  }finally{if(token===revision.current)wait(false)}
 }
 useEffect(()=>{
  if(initialFile)void load(initialFile,'')
  else if(exampleRoute())void load(null,'')
  else if(linked)setData({report:linked.report,name:linked.name,example:false,revision:++revision.current})
  return ()=>{revision.current++}
 },[initialFile,linked])
 function reset(){clearExample();revision.current++;setData(undefined);fail('');wait(false);rate('')}
 return <section className={'kta'+(drag?' kta-drag':'')} aria-label="Trajectory quality checks"
  onDragOver={e=>{e.preventDefault();hover(true)}} onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))hover(false)}}
  onDrop={e=>{
   e.preventDefault();hover(false)
   if(e.dataTransfer.files.length===1)void load(e.dataTransfer.files[0],fps)
   else fail('Drop one JSONL or CSV file at a time.')
  }}>
  <div className={data?'kta-loaded':'kta-intro'}>
   <div>
    {data?<div className="kta-file"><strong>{data.name}</strong><span>{data.example?'Synthetic':data.report.synthetic?'Includes synthetic data':'Local file'} · {data.report.format.toUpperCase()}</span></div>:
    <><div className="kta-kicker">Robot telemetry / Preflight</div>
     <h2>Find gaps in the control log.</h2>
     <p>Drop a JSONL or CSV file here to check episode timing, vector integrity and abrupt changes in robot actions and states.</p></>}
    <div className="kta-actions kta-import">
     <input type="file" hidden ref={file} accept=".jsonl,.ndjson,.csv,.json" aria-label="Import trajectories" onChange={e=>{
      const f=e.target.files?.[0];e.target.value='';if(f)void load(f,fps)
     }}/>
     <button className="kta-black" disabled={busy} onClick={()=>file.current?.click()}>{data?'Replace file':'Import trajectories'}</button>
     {!data?.example&&<button disabled={busy} onClick={()=>void load(null,'')}>Try synthetic example</button>}
     {data&&<button onClick={reset}>Reset</button>}
    </div>
   </div>
   {!data&&!busy&&<Illustration/>}
  </div>
  {busy&&<p role="status">Checking the log locally…</p>}
  {error&&<p className="kta-error" role="alert">{error}{data?' The previous results are still shown.':''}</p>}
  <div className="kta-settings">
   <details>
    <summary>File format and limits</summary>
    <p>One sample per row in recording order. Use nonnegative integer indices, timestamps in seconds and numeric vectors. State and task_index are optional.</p>
    <code>{'{"episode_index":0,"frame_index":0,"timestamp":0,"action":[0.1,0.3],"observation.state":[0.1,0.2]}'}</code>
    <p>CSV uses numbered columns starting at zero.</p>
    <code>episode_index,frame_index,timestamp,action.0,action.1,observation.state.0,observation.state.1</code>
    <p>UTF-8 · 8 MiB · 25,000 rows · 500 episodes · 64 axes per vector · 10,000 findings. Split larger files between episodes.</p>
    <p>Set the expected frame rate before importing, or leave it blank to estimate the cadence within each episode.</p>
    <button onClick={()=>download(trajectoryDemo(),'kinetic-synthetic.jsonl','application/x-ndjson')}>Download example JSONL</button>
   </details>
   <label>Expected FPS <input aria-label="Expected FPS" inputMode="decimal" placeholder="Auto" value={fps} maxLength={12} onChange={e=>rate(e.target.value)}/> <span>Next import</span></label>
  </div>
  {data&&<Results key={data.revision} data={data}/>}
  <p className="kta-foot">Local processing only. Leaving this view clears the analysis. {data?'Hold indicates a data integrity issue. Inspect flags a pattern to review against the controller and task.':'The synthetic example includes a gap, repeated commands and an abrupt change.'}</p>
 </section>
}
