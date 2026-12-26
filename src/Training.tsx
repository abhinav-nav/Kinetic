import {useMemo,useRef,useState} from 'react'
import {Download,Split,X} from 'lucide-react'
import type {Dataset} from './desk.ts'
import {fieldStats} from './field.ts'
import {plan,exportSplit,taskCoverage} from './training.ts'
import {gripCounts,gripTargets} from './grips.ts'
import {bytesPerAnchor,countWindows,defaultWindows,maxArrayBytes} from './actionWindows.ts'
import forecast from '../scripts/semantic/forecast.py?raw'
import reader from '../scripts/semantic/read_training.py?raw'

function GripCoverage({data,result,horizon}:{data:Dataset,result:ReturnType<typeof plan>,horizon?:number}){
 const grips=gripTargets(data,result),all=gripCounts(grips,horizon??1)
 const train=gripCounts(grips.filter(g=>g.split==='train'),horizon??1)
 const returns=new Set(result.items.filter((item,i)=>item.rows&&data.field!.annotations!.labels[i].proposed.kind==='recovery').map(x=>x.episode))
 const rows=result.items.reduce((n,x)=>n+(returns.has(x.episode)?x.rows:0),0)
 const scoped=gripCounts(grips.filter(g=>returns.has(g.episode_index)),horizon??1)
 const legend=[['Return',scoped.returnFrames],['Place',scoped.frames-scoped.returnFrames],['Outside grips',rows-scoped.frames]] as const
 const n=(v:number)=>v.toLocaleString('en-US')
 const groups=(split:'train'|'validation',verb:string)=>{
  const sources=new Map(result.items.filter(x=>x.split===split).map(i=>[i.episode,i.group]))
  return new Set(grips.filter(g=>g.split===split&&g.verb===verb&&g.endExclusive-g.first>=(horizon??1))
   .map(g=>sources.get(g.episode_index))).size
 }
 const compare=horizon&&horizon>1&&data.field!.pack.robot==='ur5'&&groups('train','return')>=2&&
  groups('validation','return')>0&&groups('train','place')>=2
 return <details className="split-windows split-grips">
  <summary>Grip targets · {n(all.grips)} intervals · {n(all.frames)} rows</summary>
  {rows>0&&<>
   <p><strong>{n(scoped.returnFrames)} of {n(rows)} rows</strong> in recovery episodes fall inside a return grip. Keep the full motion for the episode task.</p>
   <div className="split-bars" aria-hidden="true">{legend.map(([key,count])=><i key={key} style={{width:count/rows*100+'%'}}/>)}</div>
   <div className="split-legend">{legend.map(([key,count])=><span key={key}><i/>{key} {n(count)}</span>)}</div>
  </>}
  <p>Each entry in <b>training/grips.jsonl</b> pairs a verb and object with its wrist frame. {data.field!.pack.robot==='ur5'?'Intervals run from the close command up to the opening command.':'Intervals are estimated from the gripper trace.'} Contact is unverified.</p>
  {horizon&&<>
   <p><strong>{n(all.complete)} complete {horizon}-step chunks</strong> stay inside one grip · {n(train.complete)} train and {n(all.complete-train.complete)} validation.{rows>0?' Of these, '+n(all.returnComplete)+' are returns.':''} Mask targets after the grip ends.</p>
   <code>python3 read_training.py . <span>--grips</span>{result.pending&&<> <span>--allow-draft</span></>}</code>
   {rows>0&&horizon>1&&(compare?<><p>Compare five training selections on your UR5 split. Each test holds out an entire recording.</p>
    <code>python3 forecast.py . <span>--grip-study</span>{result.pending&&<> <span>--allow-draft</span></>}</code></>:
    <p>For the selection study, include full chunks from two train recordings each for returns and placements, and a validation return.</p>)}
  </>}
 </details>
}

export function Training({data,labels=false,filtered=false}:{data:Dataset,labels?:boolean,filtered?:boolean}){
 const field=data.field!,p=field.pack
 const dialog=useRef<HTMLDialogElement>(null)
 const [trim,setTrim]=useState(false),[pending,setPending]=useState(false),[error,fail]=useState('')
 const stats=useMemo(()=>fieldStats({field,report:data.report}),[field,data.report])
 const [semantic,setSemantic]=useState(labels)
 const [arrays,setArrays]=useState(true)
 const [history,historySize]=useState(defaultWindows.history)
 const [horizon,horizonSize]=useState(defaultWindows.horizon)
 // Match the combined export's option order so identical manifests have identical bytes.
 const options={semantic,trim,pending,windows:semantic&&arrays?{history,horizon}:undefined}
 const result=plan(data,options)
 const coverage=semantic?taskCoverage(data,result):undefined
 const count=(part:'train'|'validation')=>countWindows(result.items,part,{history,horizon})
 const a=count('train'),b=count('validation')
 const oversize=!!options.windows&&result.rows*bytesPerAnchor(p,{history,horizon})>maxArrayBytes
 const protectedCount=a.crossings+b.crossings
 const flagged=result.items.filter(i=>i.decision==='flag').length
 const holds=result.items.filter(item=>item.blockedBy)
 const omitted=p.episodes.length-result.train-result.validation
 function save(){
  try{
   const bytes=exportSplit(data,options,reader,forecast)
   const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/zip'}))
   const a=document.createElement('a')
   a.href=url;a.download='kinetic-'+(field.key??'field')+(semantic?'-labels':'')+(result.pending?'-draft':'')+'-split.zip'
   a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
  }catch(e){fail(e instanceof Error?e.message:'Unable to create split. Reopen the recording folder and try again.')}
 }
 return <>
  <button onClick={()=>{fail('');setPending(false);setSemantic(labels);dialog.current?.showModal()}}><Split/>Prepare split</button>
  <dialog className="split-dialog" onChange={()=>fail('')} ref={dialog} aria-label="Prepare split">
   <div className="dk-line"><h2>Prepare split</h2><button onClick={()=>dialog.current?.close()} aria-label="Close split"><X/></button></div>
   <p>{p.name} · {p.frames.toLocaleString('en-US')} rows · {p.episodes.length} episodes</p>
   {filtered&&<p><strong>Entire dataset</strong> · The episode filter only affects the review queue. This split includes eligible decisions from all episodes.</p>}
   {stats.groups?<><h3>{stats.groups} original recordings</h3>
    <p>Splitting every fifth episode into validation would put {result.overlap} source recordings in both sets. Grouping by recording keeps all {stats.pairs} related groups together.</p></>:
    <p>Partitioned by episode ID. The source supplies no recording groups, so shared runs cannot be ruled out.</p>}
   {!!stats.measured&&<p>{stats.measured} measured and {stats.commanded} target rotation wraps. Small changes in tool orientation are preserved.</p>}
   {!!stats.repeats&&<p>{stats.repeats} repeated camera frames. The logged state changed in {stats.whileChanged} pairs. All are retained unless covered by a selected trim or exclusion.</p>}
   {!!stats.trim&&<label><input type="checkbox" checked={trim} onChange={e=>setTrim(e.target.checked)}/><span>Trim stationary edges <small>{stats.edge} episodes have unchanged actions and states for at least 0.5 s. Keep six samples of context. Dwell may be intentional.</small></span></label>}
   {field.annotations&&<label><input type="checkbox" checked={semantic} onChange={e=>setSemantic(e.target.checked)}/><span>Use semantic training labels<small>Includes confirmed labels and their frame evidence. Drafts can include supported pending proposals. Flagged labels always stay out.</small></span></label>}
   <label><input type="checkbox" checked={pending} onChange={e=>setPending(e.target.checked)}/><span>Include unreviewed episodes as a draft <small>Held and excluded episodes always stay out.</small></span></label>
   <div className="split-counts">{[[result.train,'Train'],[result.validation,'Validation'],[omitted,'Omitted'],[result.rows.toLocaleString('en-US'),'Rows']].map(([n,s])=><div key={s}><b>{n}</b>{s}</div>)}</div>
   {flagged>0&&<p><strong>{flagged} flagged · omitted</strong> from both partitions. The review file in this ZIP retains flags and comments.</p>}
   {!!holds.length&&<details className="split-windows ml-held-list">
    <summary>{holds.length} linked {holds.length===1?'recovery':'recoveries'} on hold · omitted</summary>
    <p>These returns depend on an earlier grip that a reviewer has flagged. Resolve the earlier evidence before including them in a semantic split.</p>
    {holds.map(h=><p key={h.episode}>Episode {h.episode} · held by episode {h.blockedBy!.episode}, F{h.blockedBy!.frame}</p>)}
   </details>}
   {coverage&&result.rows>0&&<details className="split-windows">
    <summary>Task coverage · {coverage.train.instructions} in train · {coverage.validationOnly.length} validation only</summary>
    <p>Recovery episodes · {coverage.train.recoveries} train and {coverage.validation.recoveries} validation.</p>
    {coverage.validationOnly.length?<><p>These instructions appear only in validation. An unseen phrase may still describe a familiar skill. Keep the recording groups intact when filling gaps.</p>
     {coverage.validationOnly.map(g=><div className="split-missing" key={g.instruction}>
      <strong>{g.episodes.length===1?'Episode ':'Episodes '}{g.episodes.join(', ')} · {g.rows.toLocaleString('en-US')} rows</strong>
      <div>{g.instruction}</div>
     </div>)}</>:<p>{result.validation?'All validation instructions also occur in training.':'No validation episodes selected.'}</p>}
   </details>}
   {semantic&&result.rows>0&&<GripCoverage data={data} result={result} horizon={options.windows?.horizon}/>}
   {semantic&&<details className="split-windows">
    <summary>{arrays?'NumPy · '+history+' state '+(history===1?'frame':'frames')+' · '+horizon+' action '+(horizon===1?'step':'steps'):'NumPy arrays off'}</summary>
    <label><input type="checkbox" checked={arrays} onChange={e=>setArrays(e.target.checked)}/>Include NumPy arrays and padding masks</label>
    {arrays&&<>
     <div className="split-shape">
      <label>State history<select value={history} onChange={e=>historySize(+e.target.value)}>{[1,2,4,8].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
      <label>Action steps<select value={horizon} onChange={e=>horizonSize(+e.target.value)}>{[1,8,16,32,50,64].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
     </div>
     {result.rows>0&&<p className="split-masks">{(a.full+b.full).toLocaleString('en-US')} complete windows · {(a.padded+b.padded).toLocaleString('en-US')} padded. {protectedCount>0?protectedCount.toLocaleString('en-US')+' would cross episode boundaries if rows were simply concatenated. ':''}Padded targets must be excluded from loss.</p>}
     <p>Run the bundled reader with NumPy to verify the arrays.</p>
     <code>python3 read_training.py . --arrays{result.pending?' --allow-draft':''}</code>
     {horizon>1&&result.train>0&&result.validation>0?<><p>Fit a motion forecast on train and score held-out commands.</p>
      <code>python3 forecast.py .{result.pending?' --allow-draft':''}</code></>:<p>To test a motion forecast, include train and validation episodes and at least two action steps.</p>}
    </>}
   </details>}
   {oversize&&<p role="alert">This array selection exceeds 64 MiB. Reduce action steps or turn off NumPy arrays.</p>}
   <p>{result.removed.toLocaleString('en-US')} rows trimmed · {result.pending} pending. {semantic?'Includes both CSV versions, tasks, evidence and review notes. Linked grips may reference omitted episodes.':'Includes two CSV files and review notes.'} The manifest links to the source cameras. Video stays separate.</p>
   {!result.rows?<p>{semantic?'Confirm a label or enable draft proposals.':'Keep an episode or include unreviewed data to export.'}</p>:(!result.train||!result.validation)&&<p>Only one partition has eligible episodes.</p>}
   {error&&<p role="alert">{error}</p>}
   <button disabled={!result.rows||oversize} onClick={save}><Download/>Download {result.pending?'draft':'split'} ZIP</button>
  </dialog>
 </>
}
