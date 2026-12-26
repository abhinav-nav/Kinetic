import {useMemo,useRef,useState} from 'react'
import {Download,Split,X} from 'lucide-react'
import type {Dataset} from './desk.ts'
import {fieldStats} from './field.ts'
import {plan,exportSplit,taskCoverage} from './training.ts'
import {bytesPerAnchor,countWindows,defaultWindows,maxArrayBytes} from './actionWindows.ts'
import forecast from '../scripts/semantic/forecast.py?raw'
import reader from '../scripts/semantic/read_training.py?raw'

export function Training({data,labels=false,filtered=false}:{data:Dataset,labels?:boolean,filtered?:boolean}){
 const field=data.field!,p=field.pack
 const dialog=useRef<HTMLDialogElement>(null)
 const [trim,setTrim]=useState(false),[pending,setPending]=useState(false),[error,fail]=useState('')
 const stats=useMemo(()=>fieldStats({field,report:data.report}),[field,data.report])
 const [semantic,setSemantic]=useState(labels)
 const [arrays,setArrays]=useState(true)
 const [history,historySize]=useState(defaultWindows.history)
 const [horizon,horizonSize]=useState(defaultWindows.horizon)
 const options={trim,pending,semantic,windows:semantic&&arrays?{history,horizon}:undefined}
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
