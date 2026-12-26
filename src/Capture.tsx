import {SetupCheck} from './SetupCheck.tsx'
import {instructionConflict} from './instruction.ts'
import {BatchPanel} from './BatchPanel.tsx'
import {createPreflight,canStartLive,recognizeClip,type Preflight,type Clip} from './preflight.ts'
import {CheckTrace} from './Language.tsx'
import {LiveLevelBar,SpeechEvidence} from './VoicePanel.tsx'
import type {VoiceTrace,LiveLevel} from './voiceTrace.ts'
import {getFrame} from './video.ts'
import type {Calibration} from './calibration.ts'
import CalibrationPanel from './CalibrationPanel.tsx'
import clean from './clips/clean.mp4'
import detour from './clips/detour.mp4'
import bump from './clips/bump.mp4'
import React,{useRef,useState,useEffect} from 'react'
import {ArrowRight,Camera,CircleStop,Mic,Upload,Square,ScanLine} from 'lucide-react'
import {type Command,type Task,type Word,localCommand,titles,type Outcome,time} from './domain.ts'
import {type Sample,tracker,evaluate,type Result} from './engine.ts'
import {checkingPlacement,continuity} from './continuity.ts'
import {type Take,download,pack,makeTake} from './archive.ts'
import {startJournal,type Interruption} from './recovery.ts'
import {Overlay,StatusPill,TaskLine,Speak} from './view.tsx'
import {microphone,post} from './speech.ts'
const clips={clean,detour,bump}
const names={clean:'Clean transfer',detour:'Hidden detour',bump:'Camera bump'}
export type RetryTarget=Pick<Take,'id'|'origin'|'command'>&{projectId?:string}
type Props={initialVideo?:File,enabled:boolean,parent?:RetryTarget,save:(t:Take)=>Promise<void>,open:(t:Take)=>void,reviewBatch:(id:string)=>void,
 returnToProject:(projectId:string,takeId:string)=>void}
export default function Live({initialVideo,enabled,parent,save,open,reviewBatch,returnToProject}:Props){
 const [batch,switchBatch]=useState(false)
 const video=useRef<HTMLVideoElement>(null),stream=useRef<MediaStream|null>(null),url=useRef(''),rid=useRef(0)
 const [cal,calibrate]=useState<Calibration|null>(null),[editing,edit]=useState('')
 const preview=useRef<HTMLCanvasElement>(null)
 const [demo,demoClip]=useState<Clip>('detour')
 const [check,inspect]=useState<Preflight|null>(null),[feedIssue,warn]=useState('')
 const [storeError,lost]=useState(false)
 const [noBackup,backupError]=useState(false)
 const interrupt=useRef<((why:Interruption)=>void)|null>(null)
 const mic=useRef<ReturnType<typeof microphone>|null>(null)
 const [level,meter]=useState<LiveLevel|null>(null)
 const spoken=useRef<{text:string,words:Word[],speech:VoiceTrace}|null>(null)
 const [mode,setMode]=useState<'camera'|'video'|'test'|null>(null),[recording,record]=useState(false)
 const [text,type]=useState(parent?.command.text??'Move the red block into the blue bin.')
 const [cmd,set]=useState<Command|undefined>(parent?.command)
 const [model,choose]=useState(enabled&&!parent?.projectId),[voice,status]=useState(''),[partial,part]=useState(''),[error,err]=useState('')
 const changedTask=parent&&cmd?.task&&(parent.command.task.object!==cmd.task.object||parent.command.task.bin!==cmd.task.bin)
 const changedSource=parent&&mode&&((mode==='test')!==(parent.origin==='fixture'||parent.origin==='test'))
 const separate=changedTask||changedSource
 const [busy,doing]=useState(false),[file,setFile]=useState(''),[saved,done]=useState<Take>()
 const linked=parent&&(saved?!!saved.parent:!separate)
 const [samples,show]=useState<Sample[]>([]),[result,verdict]=useState<Result>()
 const [speak,sound]=useState(false),[saving,savingNow]=useState(false)
 const raf=useRef(0),complete=useRef<()=>void>(()=>{}),operation=useRef(0)
 const audio=voice==='Connecting'||voice==='Listening'||voice==='Transcribing'
 function startCalibration(){
  const canvas=document.createElement('canvas')
  canvas.width=640;canvas.height=360
  if(!video.current||video.current.readyState<2){err('Wait for a camera frame.');return}
  getFrame(video.current,canvas.getContext('2d')!)
  edit(canvas.toDataURL('image/png'))
 }
 useEffect(()=>{
  inspect(null);warn('')
  if(!mode||recording||editing||saved)return
  const canvas=cal?preview.current:document.createElement('canvas')
  if(!canvas)return
  canvas.width=640;canvas.height=360
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  if(!ctx){warn('Preview unavailable. Reopen the station.');return}
  const source=mode==='camera'?'camera':'file',gen=rid.current
  let assess=createPreflight(640,360,source)
  const draw=()=>{
   if(gen!==rid.current)return
   const el=video.current
   if(!el||el.readyState<2||!el.videoWidth||el.ended||el.error){
    inspect(null);warn('No readable frame. Check the source and reload it.')
    assess=createPreflight(640,360,source)
    return
   }
   try{
    const state=assess(getFrame(el,ctx,cal),el.currentTime*1000,performance.now())
    inspect(state);warn('')
   }catch{
    inspect(null);warn('Could not read this view. Reset the calibration or change source.')
    assess=createPreflight(640,360,source)
   }
  }
  draw()
  if(mode==='camera'){const id=setInterval(draw,115);return ()=>clearInterval(id)}
 },[cal,mode,recording,editing,saved])
 function release(){
  rid.current++;cancelAnimationFrame(raf.current)
  stream.current?.getTracks().forEach(t=>t.stop());stream.current=null
  const el=video.current
  if(el){el.pause();el.srcObject=null;el.removeAttribute('src');el.load()}
  if(url.current){URL.revokeObjectURL(url.current);url.current=''}
 }
 useEffect(()=>{
  function leave(){
   if(interrupt.current)interrupt.current('Tab hidden')
   else if(stream.current){release();setMode(null);calibrate(null);edit('')}
   mic.current?.cancel();status('');part('')
  }
  function visibility(){if(document.hidden)leave()}
  document.addEventListener('visibilitychange',visibility)
  window.addEventListener('pagehide',leave)
  return ()=>{
   document.removeEventListener('visibilitychange',visibility)
   window.removeEventListener('pagehide',leave)
   interrupt.current?.('Left capture')
   release();operation.current++;mic.current?.cancel()
  }
 },[])
 useEffect(()=>{if(initialVideo)void setup(initialVideo)},[initialVideo])
 async function setup(f?:File,example?:Clip){
  release();calibrate(null);edit('');setMode(null);err('');setFile('');show([]);verdict(undefined);done(undefined)
  const gen=rid.current,el=video.current!
  try{
   if(f){
    try{example=await recognizeClip(f,clips)??undefined}
    catch{if(gen===rid.current)err('Unable to verify the sample source. Reload the station and retry.');return}
    if(gen!==rid.current)return
   }
   el.onloadeddata=()=>{if(rid.current===gen)setMode(example?'test':f?'video':'camera')}
   el.onerror=()=>{if(rid.current===gen)err('Could not read this video. Try MP4 or WebM.')}
   if(example){
    demoClip(example)
    el.src=clips[example]
    setFile('Synthetic MP4 · '+names[example]+' · excluded from dataset')
   }else if(f){
    url.current=URL.createObjectURL(f);el.src=url.current;setFile(f.name)
   }else{
    const media=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1280},height:{ideal:720}},audio:false})
    if(gen!==rid.current||document.hidden){media.getTracks().forEach(t=>t.stop());return}
    stream.current=media;el.srcObject=media;await el.play()
   }
  }catch{if(rid.current===gen){release();setMode(null);err('Camera unavailable. Check permission or choose a local video.')}}
 }
 async function parse(input:string){
  const id=++operation.current
  doing(true);err('');set(undefined)
  try{
   const c=model?await post<Command>('task',{text:input}):localCommand(input)
   if(id!==operation.current)return
   if(!c.task)err(c.warning||'Name one red or green block and one blue or gold bin. Then confirm again.')
   const dictation=spoken.current
   set(model&&dictation&&dictation.text===input&&c.text===input?{...c,words:dictation.words,speech:dictation.speech}:c)
  }catch(e){if(id===operation.current)err((e as Error).message+'. Retry or switch to local mode.')}
  finally{if(id===operation.current)doing(false)}
 }
 function dictate(){
  if(audio){if(voice==='Listening')mic.current?.stop();else {mic.current?.cancel();status('')};return}
  err('');part('');set(undefined);meter(null);spoken.current=null
  mic.current=microphone((state,p)=>{status(state);part(p??'')},(v,words,speech)=>{
   status('');part('');type(v);spoken.current={text:v,words,speech};void parse(v)
  },meter)
 }
 async function start(){
  if(!mode||!cmd?.task||instructionConflict(cmd)||recording||saved||document.hidden||interrupt.current)return
  const v=video.current!, gen=rid.current
  if(mode==='camera'&&(!canStartLive(check,v.currentTime*1000)||v.readyState<2||v.ended)){
   err('Wait for a fresh, stable camera view.');return
  }
  const command={...cmd,task:cmd.task},source=mode
  const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360
  const context=canvas.getContext('2d',{willReadFrequently:true})!
  const detect=tracker(640,360),data:Sample[]=[],frames:string[]=[]
  let stopped=false,previous=-100,wall=performance.now(),fresh=wall
  let journal:ReturnType<typeof startJournal>|undefined
  const abort=(why:Interruption)=>{
   if(stopped||gen!==rid.current)return
   stopped=true;interrupt.current=null
   void journal?.seal(why)
   release();setMode(null);calibrate(null);record(false);show([]);verdict(undefined);setFile('')
   err(why+'. Capture stopped. '+(data.length?'Check Review for partial frames. ':'')+'Start a new take.')
  }
  interrupt.current=abort
  complete.current=()=>abort('Left capture')
  err('');backupError(false);record(true);show([]);verdict(undefined)
  if(mode!=='camera'){
   try{v.currentTime=0;await v.play()}catch{
    if(gen===rid.current){interrupt.current=null;record(false);err('Video playback failed.')}
    return
   }
  }
  if(gen!==rid.current)return
  if(document.hidden){abort('Tab hidden');return}
  wall=fresh=performance.now()
  const origin=mode==='camera'?v.currentTime:0
  const clock={startUTC:new Date().toISOString(),sourceTime:origin,width:v.videoWidth,height:v.videoHeight}
  const header={command,calibration:cal??undefined,clock,origin:source,parent:separate?undefined:parent?.id}
  journal=startJournal(header,()=>{if(gen===rid.current)backupError(true)})
  const finish=async()=>{
   if(stopped||gen!==rid.current||!journal)return
   stopped=true;interrupt.current=null;cancelAnimationFrame(raf.current);record(false)
   if(source!=='camera')v.pause()
   if(!data.length){err('No frame evidence. Start a fresh take.');return}
   let take:Take
   try{take=makeTake({...header,frames,samples:data},journal.id)}
   catch{stopped=false;abort('Frame error');return}
   verdict(take.result);done(take);savingNow(true)
   release();setMode(null)
   try{await journal.seal();await save(take)}catch{lost(true);err('Storage failed. Keep this page open and export the take.')}finally{savingNow(false)}
  }
  complete.current=()=>void finish()
  const measure=()=>{
   if(stopped||rid.current!==gen)return
   if(document.hidden){abort('Tab hidden');return}
   if(v.error){abort('Frame error');return}
   if(source==='camera'&&(v.ended||!stream.current?.active)){abort('Feed stalled');return}
   const t=Math.round((v.currentTime-origin)*1000)
   if(v.readyState>=2&&(v.videoWidth!==clock.width||v.videoHeight!==clock.height)){abort('Source changed');return}
   if(performance.now()-fresh>1500||t<previous){abort('Feed stalled');return}
   if(v.readyState>=2&&t-previous>=75&&t<=15000){
    const pixels=getFrame(v,context,cal)
    if(cal)preview.current?.getContext('2d')?.putImageData(pixels,0,0)
    const sample=detect(pixels,t)
    const jpeg=canvas.toDataURL('image/jpeg',.68)
    if(!jpeg.startsWith('data:image/jpeg;base64,')){abort('Frame error');return}
    data.push(sample);frames.push(jpeg);previous=t;fresh=performance.now()
    journal!.push(sample,jpeg)
    const state=evaluate(data,command.task)
    show([...data]);verdict(state)
    // Keep the first decision time and observe whether placement persists.
    if(checkingPlacement(state,t)){
     if(v.ended){void finish();return}
    }else if(!['running','waiting'].includes(state.status)){void finish();return}
   }
   if(v.ended||performance.now()-wall>15000){void finish();return}
   raf.current=requestAnimationFrame(tick)
  }
  function tick(){try{measure()}catch{abort('Frame error')}}
  tick()
 }
 const task=cmd?.task||{object:'red',bin:'blue'} as Task
 const conflict=cmd?.task&&instructionConflict(cmd)
 const checking=recording&&result?.status==='ready'
 const late=saved&&continuity(saved.samples,saved.command.task,saved.result)
 return <>
 {!parent&&!saved&&<div className="switch batch-switch">{['Single take','Batch videos'].map((label,i)=><button key={label} type="button"
   disabled={recording||!!editing||audio||busy} aria-pressed={batch===!!i} className={batch===!!i?'selected':''}
   onClick={()=>{
    if(batch===!!i)return
    release();calibrate(null);setMode(null);show([]);verdict(undefined);setFile('');err('');backupError(false);switchBatch(!!i)
   }}>{label}</button>)}</div>}
 <div className="workgrid">
 {batch?<BatchPanel command={cmd} clips={clips} running={recording} lock={record} open={reviewBatch} save={save}/>:<section className="panel visual">
  <div className="row head"><h3>{saved?'Last recorded frame':mode==='camera'?'Live camera':mode==='test'?'Synthetic clip':mode==='video'?'File preview':'Set up the station'}</h3>{checking?<span className="chip">Checking placement</span>:late?<span className="chip review">{late.severity==='discrepancy'?'Held':'Inspect'}</span>:result?<StatusPill status={result.status}/>:<small>16:9 · LOCAL</small>}</div>
  <div className={'image capture '+(!mode&&!saved?'blank':'')}>
   <video ref={video} muted playsInline preload="auto" hidden={!!saved||!mode}/>
   {cal&&mode&&<canvas width="640" height="360" ref={preview}/>}
   {saved&&<img src={saved.frames?.at(-1)} alt="Last captured frame"/>}
   <Overlay guide path={samples} task={task} sample={recording||saved?samples.at(-1):check?.sample} alert={result?.status==='block'}/>
   {recording&&<span className="rec"><b/>REC · {time(samples.at(-1)?.t||0)}</span>}
  </div>
  {mode&&!recording&&!saved&&!editing&&<SetupCheck check={check} problem={feedIssue}/>}
  <div className="setup">
  {saved?<><h2>{late?late.severity==='discrepancy'?'Placement changed':'Inspect placement':titles[saved.result.status]}</h2><p>{late?.reason??saved.result.reason}</p>
     {storeError?<button className="secondary" onClick={async()=>download(saved.id+'.kinetic.json',await pack(saved))}>Save recovery copy</button>:<button disabled={saving} className="primary" onClick={()=>open(saved)}>Review recording <ArrowRight/></button>}
    {!storeError&&saved.parent&&parent?.projectId&&<button disabled={saving} className="secondary" onClick={()=>returnToProject(parent.projectId!,saved.id)}>Prepare for project review <ArrowRight/></button>}
    {!late&&<Speak task={saved.command.task} status={saved.result.status as Outcome} enabled={enabled} auto={speak}/>}
  </>:<>
  {!recording&&<div className="source">
    <button className="secondary" onClick={()=>mode==='camera'?(release(),setMode(null),calibrate(null)):setup()}><Camera/> {mode==='camera'?'Close camera':'Use camera'}</button>
    {mode&&<button className="secondary" onClick={startCalibration}><ScanLine/>{cal?'Edit calibration':'Calibrate mat'}</button>}
    <label className="secondary"><Upload/> Choose video<input type="file" accept="video/*" onChange={e=>{const f=e.target.files?.[0];if(f)void setup(f);e.target.value=''}}/></label>
  </div>}
  {!recording&&<div className="examples"><span>Test without a camera</span>{(['detour','clean','bump'] as const).map(k=><button key={k} onClick={()=>setup(undefined,k)}>{names[k]}</button>)}</div>}
  {cal&&<p className="tiny">Planar correction active · calibrated evidence is saved in mat coordinates.</p>}
  {file&&<p>{file}</p>}
  {mode==='test'&&demo==='bump'&&<p className="tiny">Use red to blue. Open Review after capture to check whether the mat moved under the transfer.</p>}
  {mode==='test'&&<a className="sub" href={clips[demo]} download={'kinetic-simulated-'+demo+'.mp4'}>Download synthetic clip ↓</a>}
  {result&&<p className="notice">{checking?'Keep both blocks still and visible until capture stops.':result.reason}</p>}
  <div className="row matlink"><h3>One move per take</h3><a href="/station.svg" download="Kinetic-mat-A4.svg">Download A4 mat ↗</a></div>
  <ol><li>Fix an overhead camera. Align a matte red block with R1 and a green one with G1, on a neutral background.</li><li>Place the blue and gold landing zones under the guides. Confirm the task at right. Keep both blocks still for one second after starting.</li><li>Move one block. Keep both visible and still until capture stops. After placement the station checks for another 0.75 seconds, subject to the 12-second limit and available video.</li></ol>
  <p className="muted">Use consented footage. Frames are saved locally after you start. Leaving this tab stops capture. Look in Review for interrupted recordings. Files are center-cropped to 16:9 and sampled in real time without audio.</p>
  </>}
  </div>
 </section>}
 <aside className="panel right form">
  <small>{linked?'RETRY OF '+parent.id.slice(0,7).toUpperCase():'TASK SETUP'}</small>
  <h2>What should move?</h2>
  {parent?.projectId&&!saved&&<p className="tiny">Project retry · {parent.origin==='test'||parent.origin==='fixture'?'Use a synthetic clip':'Use a camera or recorded video'} with the same task. The new take stays local until you choose to share it.</p>}
  {separate&&!saved&&<p className="warning" role="status">{changedTask?'The task changed.':'Simulations and recordings stay separate.'} This will save as a new take without a retry link.</p>}
  <div className="switch wide">{['Local rules','Sarvam AI'].map((s,i)=><button key={i} disabled={busy||recording||!!saved||audio||(!enabled&&i===1)} className={model===!!i?'selected':''} onClick={()=>{choose(!!i);set(undefined);err('')}}>{s}</button>)}</div>
  <textarea aria-label="Transfer instruction" value={text} maxLength={240} disabled={recording||busy||audio||!!saved} onChange={e=>{set(undefined);spoken.current=null;status('');type(e.target.value);err('')}}/>
  {model&&<><button disabled={!!saved||recording||busy} className="secondary" onClick={dictate}>{audio?<Square/>:<Mic/>}{audio?voice==='Listening'?'Finish speaking':'Cancel':'Speak instruction'}</button>
  {voice&&<p role="status">{voice} {partial}</p>}
  {voice==='Listening'&&<LiveLevelBar value={level}/>}
  <p className="tiny">Saaras receives microphone audio. Sarvam 105B, Prism and Mayura receive the instruction text. Do not dictate personal details.</p></>}
  {!cmd?.task&&!saved&&<button className="primary" onClick={()=>parse(text.trim())} disabled={!text.trim()||audio||busy}><ScanLine/> {busy?'Parsing…':'Check instruction'}</button>}
  {error&&<p role="alert" className="warning">{error}</p>}
  {noBackup&&!saved&&<p role="alert" className="warning">Partial recording protection is unavailable. Stay on this page until saving finishes.</p>}
  {cmd?.task&&<>
    <TaskLine task={cmd.task}/><CheckTrace cmd={cmd}/>{cmd.gloss&&<p>{cmd.gloss}</p>}{cmd.warning&&<p className="warning">{cmd.warning}</p>}
    <SpeechEvidence cmd={cmd}/>
    <p className="muted">{cmd.source} · Check both colors before you start. Edit the instruction if incorrect.</p>
    {batch&&<p className="muted">One task applies to the entire batch. Speech timings belong to that instruction and are independent of each video clock.</p>}
    {enabled&&!batch&&<label className="check"><input type="checkbox" checked={speak} disabled={recording||!!saved} onChange={e=>sound(e.target.checked)}/> Speak result with Bulbul</label>}
    {conflict&&<p className="warning">{conflict} Rephrase the movement before recording.</p>}
    {!batch&&!saved&&(recording?<button className="primary stop" onClick={()=>complete.current()}><CircleStop/> End take</button>:<button className="primary" disabled={!mode||!!editing||(mode==='camera'&&check?.phase!=='ready')||!!conflict} onClick={start}>Confirm &amp; start <ArrowRight/></button>)}
    {!batch&&!mode&&!saved&&<p className="tiny">Choose a camera or video to continue.</p>}
  </>}
 </aside>
 {editing&&<CalibrationPanel frame={editing} initial={cal} onApply={c=>{calibrate(c);edit('')}} onCancel={()=>edit('')}/>}
 </div>
 </>
}
