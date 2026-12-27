import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {SplitStart} from './SplitStart.tsx'
import {Download,Split,X} from 'lucide-react'
import type {Dataset} from './desk.ts'
import {fieldStats} from './field.ts'
import {plan,exportSplit,exportWithCameras,cameraLimitMiB,taskCoverage} from './training.ts'
import {gripCounts,gripTargets} from './grips.ts'
import {bytesPerAnchor,countWindows,defaultWindows,maxArrayBytes} from './actionWindows.ts'
import {forecastCoverage,type Goal} from './splitPlanner.ts'
import {ProjectOverlap} from './ProjectOverlap.tsx'
import {CameraCoverage} from './CameraCoverage.tsx'
import {CheckSplit} from './CheckSplit.tsx'
import type {SplitProof} from './checkSplit.ts'
import {GripMatch,initialChoice} from './GripMatch.tsx'
import {SplitForecast} from './SplitForecast.tsx'
import {forecastCase} from './Forecast.tsx'
import type {ForecastView} from './WristStudy.tsx'
import {cameraRoles} from './recordingLayout.ts'
import {SplitReviews,WindowSettings,type Visit} from './SplitReviews.tsx'
import forecast from '../scripts/semantic/forecast.py?raw'
import reader from '../scripts/semantic/read_training.py?raw'

function GripCoverage({data,result,horizon,compare}:{data:Dataset,result:ReturnType<typeof plan>,horizon?:number,compare?:boolean}){
 const grips=gripTargets(data,result),all=gripCounts(grips,horizon??1)
 const train=gripCounts(grips.filter(g=>g.split==='train'),horizon??1)
 const returns=new Set(result.items.filter((item,i)=>item.rows&&data.field!.annotations!.labels[i].proposed.kind==='recovery').map(x=>x.episode))
 const rows=result.items.reduce((n,x)=>n+(returns.has(x.episode)?x.rows:0),0)
 const scoped=gripCounts(grips.filter(g=>returns.has(g.episode_index)),horizon??1)
 const legend=[['Return',scoped.returnFrames],['Place',scoped.frames-scoped.returnFrames],['Outside grips',rows-scoped.frames]] as const
 const n=(v:number)=>v.toLocaleString('en-US')
 return <details className="split-windows split-grips">
  <summary>Grip targets · {n(all.grips)} {all.grips===1?'interval':'intervals'} · {n(all.frames)} rows</summary>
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

export function Training({data,labels=false,filtered=false,review,visible}:{
 data:Dataset,labels?:boolean,filtered?:boolean,review:(visit?:Visit)=>void,visible:(on:boolean)=>void
}){
 const field=data.field!,p=field.pack
 const dialog=useRef<HTMLDialogElement>(null)
 const [shown,show]=useState(false)
 const [tab,screen]=useState<'export'|'plan'|'forecast'|'check'|'overlap'|'match'>('export')
 const [origin,from]=useState<'forecast'|'export'>('export')
 const [choice,pick]=useState(initialChoice)
 const match=()=>{from(tab==='forecast'?'forecast':'export');pick(initialChoice);screen('match')}
 const [other,compare]=useState(''),[draft,preview]=useState(false)
 const [proof,checked]=useState<SplitProof>()
 const reopenCameras=useRef(false)
 const planning=tab==='plan'
 const [goal,select]=useState<Goal>(p.robot==='ur5'&&field.annotations?.labels.some(l=>l.proposed.kind==='recovery')?'study':'forecast')
 function display(next:typeof tab){
  fail('');screen(next);show(true);visible(true)
  dialog.current?.showModal()
 }
 useLayoutEffect(()=>{
  if(shown&&dialog.current){
   if(reopenCameras.current){
    reopenCameras.current=false
    const section=dialog.current.querySelector<HTMLDetailsElement>('.cc-history')
    if(section){
     section.open=true
     section.querySelector('summary')?.focus({preventScroll:true})
     section.scrollIntoView({block:'start'})
     return
    }
   }
   dialog.current.scrollTop=0
   dialog.current.querySelector<HTMLElement>(tab==='match'?'.gm-back':'[aria-pressed="true"]')?.focus({preventScroll:true})
  }
 },[shown,tab])
 const [trim,setTrim]=useState(false),[pending,setPending]=useState(false),[error,fail]=useState('')
 const stats=useMemo(()=>fieldStats({field,report:data.report}),[field,data.report])
 const [semantic,setSemantic]=useState(labels)
 const [arrays,setArrays]=useState(true)
 const [cameras,includeCameras]=useState(false)
 const [progress,update]=useState('')
 const controller=useRef<AbortController|null>(null)
 useEffect(()=>()=>{controller.current?.abort()},[])
 const [shape,change]=useState(defaultWindows)
 const {history,horizon}=shape
 // Match the combined export's option order so identical manifests have identical bytes.
 const options={semantic,trim,pending,windows:semantic&&arrays?{history,horizon}:undefined}
 const result=plan(data,options)
 const coverage=semantic?taskCoverage(data,result):undefined
 const usable=shown&&!planning&&options.windows&&result.rows>0?forecastCoverage(data,result,shape):undefined
 const count=(part:'train'|'validation')=>countWindows(result.items,part,{history,horizon})
 const a=count('train'),b=count('validation')
 const oversize=!!options.windows&&result.rows*bytesPerAnchor(p,{history,horizon})>maxArrayBytes
 const protectedCount=a.crossings+b.crossings
 const flagged=result.items.filter(i=>i.decision==='flag').length
 const holds=result.items.filter(item=>item.blockedBy)
 const withMedia=!!options.windows&&cameras
 const clipCount=(result.train+result.validation)*p.cameras.length
 // The clip being inspected may change without changing the split.
 // Invalidate results on any review edit, dataset or export option change.
 const identity=useMemo(()=>({}),[data.checks,data.report,field,trim,pending,semantic,arrays,cameras,history,horizon])
 const [scored,store]=useState<{identity:object}&ForecastView>()
 const [study,setStudy]=useState({open:false,minimum:.95})
 const current=scored?.identity===identity?scored:undefined
 async function trainPolicy(){
  if(!window.confirm('Send this '+(result.pending?'draft':'reviewed')+' split to Policy Studio? The training server receives the split ZIP, including review notes, without camera clips. Results include sample states and actions and expire in 7 days. No new Sarvam requests.'))return
  const job=new AbortController()
  controller.current=job
  update('Submitting split…')
  fail('')
  try{
   const bytes=exportSplit(data,options,reader,forecast)
   const headers={'X-Kinetic':'1'}
   const session=await fetch('/v1/session',{method:'POST',headers,signal:job.signal})
   if(!session.ok)throw Error('Could not open the training workspace.')
   const url='/v1/runs?format=zip&name='+encodeURIComponent(p.name+(result.pending?' · Draft':' · Reviewed'))
   const response=await fetch(url,{method:'POST',headers,signal:job.signal,body:new Uint8Array(bytes)})
   const row=await response.json()
   if(!response.ok)throw Error(row.detail)
   location.assign('/train?run='+encodeURIComponent(row.id))
  }catch(e){if(!job.signal.aborted)fail(e instanceof Error?e.message:'Could not train this split.')}
  finally{if(controller.current===job){controller.current=null;update('')}}
 }
 async function save(){
  if(controller.current)return
  const job=new AbortController()
  controller.current=job
  fail('')
  try{
   const bytes=withMedia?await exportWithCameras(data,options,reader,forecast,job.signal,
    (n,total)=>update(n===total?'Packing ZIP…':'Checking cameras · '+n+' / '+total)):exportSplit(data,options,reader,forecast)
   if(job.signal.aborted)return
   const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/zip'}))
   const a=document.createElement('a')
   a.href=url;a.download='kinetic-'+(field.key??'field')+(semantic?'-labels':'')+(result.pending?'-draft':'')+(withMedia?'-rgb':'')+'-split.zip'
   a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
  }catch(e){if(!job.signal.aborted)fail(e instanceof Error?e.message:'Unable to create split. Reopen the recording folder and try again.')}
  finally{if(controller.current===job){controller.current=null;update('')}}
 }
 return <>
  <button onClick={()=>{review(undefined);setPending(false);includeCameras(false);setSemantic(labels);display('export')}}><Split/>Prepare split</button>
  <dialog className="split-dialog" data-plan={planning} data-match={tab==='match'} onClose={()=>{if(dialog.current?.open)return;controller.current?.abort();controller.current=null;update('');show(false);visible(false)}} onChange={()=>fail('')} ref={dialog} aria-label="Prepare split">
   <div className="dk-line"><h2>{tab==='match'?'Compare grip paths':'Prepare split'}</h2><button onClick={()=>dialog.current?.close()} aria-label="Close split"><X/></button></div>
   <p>{p.name} · {p.frames.toLocaleString('en-US')} rows · {p.episodes.length} episodes</p>
   {tab!=='match'&&<div className="sr-nav" data-tools={field.annotations?4:2} role="group" aria-label="Split tools">
    <button disabled={!!progress} aria-pressed={tab==='export'||tab==='overlap'} onClick={()=>screen('export')}>Export ZIP</button>
    {field.annotations&&<>
     <button disabled={!!progress} aria-pressed={planning} onClick={()=>screen('plan')}>Plan reviews</button>
     <button disabled={!!progress} aria-pressed={tab==='forecast'} onClick={()=>screen('forecast')}>Forecast</button>
    </>}
    <button disabled={!!progress} aria-pressed={tab==='check'} onClick={()=>screen('check')}>Check ZIP</button>
   </div>}
   {shown&&(tab==='match'?<GripMatch {...{data,options,identity,withMedia,choice,choose:pick}} back={()=>screen(origin)} open={visit=>{
    dialog.current?.close()
    review({...visit,back:()=>display('match')})
   }}/>:tab==='overlap'?<ProjectOverlap data={data} scope={{semantic,trim}} choice={other} choose={compare}
    draft={draft} preview={preview} back={()=>screen('export')} open={visit=>{
     dialog.current?.close()
     review({...visit,back:()=>display('overlap')})
    }}/>:tab==='check'?<CheckSplit data={data} proof={proof} store={checked} open={visit=>{
    dialog.current?.close()
    review({...visit,back:()=>display('check')})
   }} prepare={({options:o,clips})=>{
    setTrim(o.trim);setSemantic(!!o.semantic);setPending(o.pending);setArrays(!!o.windows);includeCameras(clips>0)
    if(o.windows)change(o.windows)
    screen('export')
   }}/>:tab==='forecast'?<SplitForecast key={[semantic,arrays,pending,trim,history,horizon,cameras].join('-')}
    {...{data,options,withMedia,result,oversize,save,progress,error,match}} view={current} show={value=>store({...value,identity})}
    usable={!!usable?.forecast} setDraft={setPending} enable={()=>{setSemantic(true);setPending(false);setArrays(true)}}
    planView={()=>screen('plan')} exportView={()=>screen('export')}
    controls={study} setControls={setStudy} wrist={({episode:subject,weakest:{episode,frame,score}})=>{
     const n=p.episodes.findIndex(c=>c.id===episode)
     if(n<0)return
     dialog.current?.close()
     review({target:{n,episode,frame,camera:cameraRoles(p).wrist,split:result.items[n].split},
      wrist:{subject,score},checks:data.checks,back:()=>display('forecast')})
    }}
    inspect={row=>{
     const n=p.episodes.findIndex(c=>c.id===row.worst.episode)
     const sample=n<0?undefined:forecastCase(data,n,row)
     if(!sample){fail('The forecast no longer matches this recording. Reopen the split.');return}
     dialog.current?.close()
     review({target:{n,episode:sample.episode,frame:sample.anchor,camera:sample.view,split:'validation'},
      forecast:sample,checks:data.checks,back:()=>display('forecast')})
    }}/>:
    planning?<SplitReviews {...{data,goal,select,shape,change,trim}} open={target=>{
    dialog.current?.close()
    review({target,back:()=>display('plan')})
   }} exportView={()=>{setSemantic(true);setPending(false);setArrays(true);screen('export')}}/>:<>
   <fieldset disabled={!!progress}>
   <SplitStart {...{data,result,options,match}} draft={()=>setPending(true)} open={(target,semantic)=>{
    dialog.current?.close()
    review({target,start:{semantic},back:()=>display('export')})
   }}/>
   {filtered&&<p><strong>Entire dataset</strong> · Filters only affect the review queue.</p>}
   {!!stats.trim&&<label><input type="checkbox" checked={trim} onChange={e=>setTrim(e.target.checked)}/><span>Trim stationary edges <small>{stats.edge} episodes have unchanged actions and states for at least 0.5 s. Keep six samples of context. Dwell may be intentional.</small></span></label>}
   {field.annotations&&<label><input type="checkbox" checked={semantic} onChange={e=>setSemantic(e.target.checked)}/><span>Use semantic training labels<small>Add task instructions and frame evidence. Starts with confirmed labels only.</small></span></label>}
   <label><input type="checkbox" checked={pending} onChange={e=>setPending(e.target.checked)}/><span>Include unreviewed episodes as a draft <small>Flags, holds and exclusions stay out.</small></span></label>
   </fieldset>
   {!!result.rows&&<div className="sp-bundle">
    <p>CSV · Review notes{semantic&&' · Tasks and evidence'}{options.windows&&' · NumPy ('+history+' '+(history===1?'state':'states')+', '+horizon+(horizon===1?' action':' actions')+')'}{withMedia?' · '+clipCount+' full clips':' · Video separate'}{result.removed>0&&' · '+result.removed.toLocaleString('en-US')+' rows trimmed'}</p>
    {(!result.train||!result.validation)&&<p>Only one partition has eligible episodes.</p>}
   </div>}
   {oversize&&<p role="alert">This array selection exceeds 64 MiB. Reduce action steps or turn off NumPy arrays.</p>}
   {error&&<p role="alert">{error}</p>}
   {progress&&<p role="status">{progress} · Close this dialog to cancel.</p>}
   <button className="sp-export" disabled={!result.rows||oversize||!!progress} onClick={save}><Download/>Download {result.pending?'draft':'split'} ZIP</button>
   <fieldset disabled={!!progress}>
   {document.documentElement.dataset.studio==='yes'&&<button className="po-open" disabled={!result.train||!result.validation||oversize} onClick={trainPolicy}>
    {result.train&&result.validation?'Train a policy from this split':'Select both train and validation episodes to train'} <span>Studio →</span></button>}
   <button className="po-open" aria-label="Check project overlap" disabled={!!progress} onClick={()=>{preview(pending);screen('overlap')}}>Check project overlap <span>Compare →</span></button>
   {usable?.forecast&&!oversize&&<button className="sf-open" onClick={()=>screen('forecast')}>Test motion and wrist scores <span>Forecast →</span></button>}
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
   {semantic&&result.rows>0&&<GripCoverage data={data} result={result} horizon={options.windows?.horizon} compare={usable?.study}/>}
   {semantic&&<details className="split-windows">
    <summary>{arrays?'NumPy · '+history+' state '+(history===1?'frame':'frames')+' · '+horizon+' action '+(horizon===1?'step':'steps'):'NumPy arrays off'}</summary>
    <label><input type="checkbox" checked={arrays} onChange={e=>setArrays(e.target.checked)}/>Include NumPy arrays and padding masks</label>
    {arrays&&<>
     <WindowSettings shape={shape} change={change}/>
     {result.rows>0&&<p className="split-masks">{(a.full+b.full).toLocaleString('en-US')} complete windows · {(a.padded+b.padded).toLocaleString('en-US')} padded. {protectedCount>0?protectedCount.toLocaleString('en-US')+' would cross episode boundaries if rows were simply concatenated. ':''}Padded targets must be excluded from loss.</p>}
     <p>Run the bundled reader with NumPy to verify the arrays.</p>
     <code>python3 read_training.py . --arrays{result.pending?' --allow-draft':''}</code>
     {usable?.forecast?<><p>Fit a motion forecast on train and score held-out commands.</p>
      <code>python3 forecast.py .{result.pending?' --allow-draft':''}</code></>:<p>For a forecast, include unpadded histories with a previous command and at least two action steps in both partitions. Choose Plan reviews to find eligible episodes.</p>}
    </>}
   </details>}
   {options.windows&&result.rows>0&&<CameraCoverage {...{data,options,result,withMedia}} setHistory={n=>change({...shape,history:n})} inspect={target=>{
    dialog.current?.close()
    review({target,cameraRun:{view:target.view,first:target.first},back:()=>{
     reopenCameras.current=true
     display('export')
    }})
   }}/>}
   {options.windows&&result.rows>0&&<details className="split-windows split-rgb">
    <summary>Camera inputs · {p.cameras.length} {p.cameras.length===1?'view':'views'} · {history*p.cameras.length} RGB {history*p.cameras.length===1?'image':'images'} per sample</summary>
    <div className="split-tensors">
     <div><span>Observed RGB</span><b>{history} × {p.cameras.length} × 224 × 224 × 3</b></div>
     <div><span>Robot state</span><b>{history} × {p.states.length}</b></div>
     <div><span>Action targets</span><b>{horizon} × {p.actions.length}</b></div>
    </div>
    <p>{p.cameras.join(' + ')} · Each history ends at the current frame. Use the state padding mask for both camera and robot history. Targets start at the current frame.</p>
    <p>Run the bundled reader with NumPy, FFmpeg and ffprobe. It verifies each clip and decodes a sample per episode. See <b>RGB.md</b> for batches.</p>
    <code>python3 read_training.py . --rgb {withMedia?'cameras':field.files?'../prepared':'../Kinetic-review.zip'}{result.pending?' --allow-draft':''}</code>
    {!withMedia&&<p>{field.files?'Replace ../prepared with your prepared folder.':'Use the matching reviewer ZIP or the path to the prepared clips.'}</p>}
   </details>}
   {options.windows&&result.rows>0&&<label><input type="checkbox" checked={cameras} onChange={e=>includeCameras(e.target.checked)}/><span>Include {clipCount} camera {clipCount===1?'clip':'clips'} in the ZIP<small>Full viewing copies for selected episodes, including any trimmed edges. Limit {cameraLimitMiB} MiB. Keep this off to use your local clips separately.</small></span></label>}
   {semantic&&!!result.rows&&<p>Root CSVs retain source tasks. Training CSVs use the selected labels. Linked grips may reference omitted episodes.</p>}
   {stats.groups?<p>{stats.groups} original {stats.groups===1?'recording':'recordings'} · {result.overlap?'Splitting every fifth episode into validation would put '+result.overlap+' source '+(result.overlap===1?'recording':'recordings')+' in both sets. ':''}Each recording stays in one partition.</p>:
    <p>Partitioned by episode ID. The source supplies no recording groups, so shared runs cannot be ruled out.</p>}
   {(p.local||!!stats.measured||!!stats.repeats)&&<details className="sp-info">
    <summary>Source checks{p.local?' · '+p.revision.slice(0,12):''}</summary>
    {p.local&&<p>Check exported rows and clips against the prepared folder after extraction.<code className="ko-command">python3 read_training.py . --verify-source ../prepared</code></p>}
    {!!stats.measured&&<p>{stats.measured} measured and {stats.commanded} target rotation wraps. Small changes in tool orientation are preserved.</p>}
    {!!stats.repeats&&<p>{stats.repeats} repeated camera frames. The logged state changed in {stats.whileChanged} pairs. All are retained unless covered by a selected trim or exclusion.</p>}
   </details>}
   </fieldset>
   </>)}
  </dialog>
 </>
}
