import clean from './clips/clean.mp4'
import detour from './clips/detour.mp4'
import React,{useRef,useState,useEffect} from 'react'
import {ArrowRight,Camera,CircleStop,Mic,Upload,Square,ScanLine} from 'lucide-react'
import {type Command,type Task,type Word,localCommand,titles,type Outcome,time} from './domain.ts'
import {type Sample,tracker,evaluate,type Result} from './engine.ts'
import {type Take,type Capture,makeTake} from './archive.ts'
import {Overlay,StatusPill,TaskLine,Speak} from './view.tsx'
import {microphone,post} from './speech.ts'
type Props={enabled:boolean,parent?:Take,save:(t:Take)=>Promise<void>,open:(t:Take)=>void}
export default function Live({enabled,parent,save,open}:Props){
 const video=useRef<HTMLVideoElement>(null),stream=useRef<MediaStream|null>(null),url=useRef(''),rid=useRef(0)
 const mic=useRef<ReturnType<typeof microphone>|null>(null)
 const [mode,setMode]=useState<'camera'|'video'|'test'|null>(null),[recording,record]=useState(false)
 const [text,type]=useState(parent?.command.text??'Move the red block into the blue bin.')
 const [cmd,set]=useState<Command|undefined>(parent?.command)
 const [model,choose]=useState(enabled),[voice,status]=useState(''),[partial,part]=useState(''),[error,err]=useState('')
 const [busy,doing]=useState(false),[file,setFile]=useState(''),[saved,done]=useState<Take>()
 const [samples,show]=useState<Sample[]>([]),[result,verdict]=useState<Result>()
 const [speak,sound]=useState(false),[saving,savingNow]=useState(false)
 const raf=useRef(0),complete=useRef<()=>void>(()=>{}),operation=useRef(0)
 const audio=voice==='Connecting'||voice==='Listening'||voice==='Transcribing'
 function release(){
  rid.current++;cancelAnimationFrame(raf.current)
  stream.current?.getTracks().forEach(t=>t.stop());stream.current=null
  const el=video.current
  if(el){el.pause();el.srcObject=null;el.removeAttribute('src');el.load()}
  if(url.current){URL.revokeObjectURL(url.current);url.current=''}
 }
 useEffect(()=>()=>{release();operation.current++;mic.current?.cancel()},[])
 async function setup(f?:File,example?:'clean'|'detour'){
  release();setMode(null);err('');setFile('');show([]);verdict(undefined);done(undefined)
  const gen=rid.current,el=video.current!
  try{
   el.onloadeddata=()=>{if(rid.current===gen)setMode(example?'test':f?'video':'camera')}
   el.onerror=()=>{if(rid.current===gen)err('Could not read this video. Try MP4 or WebM.')}
   if(example){
    el.src=example==='clean'?clean:detour
    setFile('Synthetic MP4 · '+(example==='clean'?'clean transfer':'hidden detour')+' · excluded from dataset')
   }else if(f){
    url.current=URL.createObjectURL(f);el.src=url.current;setFile(f.name)
   }else{
    const media=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1280},height:{ideal:720}},audio:false})
    if(gen!==rid.current){media.getTracks().forEach(t=>t.stop());return}
    stream.current=media;el.srcObject=media;await el.play()
   }
  }catch{if(rid.current===gen){release();setMode(null);err('Camera unavailable. Check permission or choose a local video.')}}
 }
 async function parse(input:string,words?:Word[]){
  const id=++operation.current
  doing(true);err('');set(undefined)
  try{
   const c=model?await post<Command>('task',{text:input}):localCommand(input)
   if(id!==operation.current)return
   if(!c.task)err('Name one red or green block and one blue or gold bin. Then confirm again.')
   set({...c,words})
  }catch(e){if(id===operation.current)err((e as Error).message+'. Retry or switch to local mode.')}
  finally{if(id===operation.current)doing(false)}
 }
 function dictate(){
  if(audio){if(voice==='Listening')mic.current?.stop();else {mic.current?.cancel();status('')};return}
  err('');part('');set(undefined)
  mic.current=microphone((state,p)=>{status(state);if(p)part(p)},(v,words)=>{status('');part('');type(v);void parse(v,words)})
 }
 async function start(){
  if(!mode||!cmd?.task||recording||saved)return
  const v=video.current!, gen=rid.current
  const command={...cmd,task:cmd.task},source=mode
  const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360
  const context=canvas.getContext('2d',{willReadFrequently:true})!
  const detect=tracker(640,360),data:Sample[]=[],frames:string[]=[]
  let stopped=false,previous=-100,wall=performance.now()
  err('');record(true);show([]);verdict(undefined)
  if(mode!=='camera'){
   try{v.currentTime=0;await v.play()}catch{record(false);err('Video playback failed.');return}
  }
  if(gen!==rid.current)return
  const origin=mode==='camera'?v.currentTime:0
  const finish=async()=>{
   if(stopped||gen!==rid.current)return
   stopped=true;cancelAnimationFrame(raf.current);record(false)
   if(source!=='camera')v.pause()
   if(!data.length){err('No frame evidence. Start a fresh take.');return}
   const take=makeTake({command,origin:source,frames,samples:data,parent:parent?.id})
   verdict(take.result);done(take);savingNow(true)
   release();setMode(null)
   try{await save(take)}catch{err('Storage failed. Keep this page open and export the take.')}finally{savingNow(false)}
  }
  complete.current=()=>void finish()
  const tick=()=>{
   if(stopped||rid.current!==gen)return
   const t=Math.round((v.currentTime-origin)*1000)
   if(v.readyState>=2&&t-previous>=75){
    const sw=Math.min(v.videoWidth,v.videoHeight*16/9),sh=sw*9/16
    context.drawImage(v,(v.videoWidth-sw)/2,(v.videoHeight-sh)/2,sw,sh,0,0,640,360)
    const sample=detect(context.getImageData(0,0,640,360),t)
    data.push(sample);frames.push(canvas.toDataURL('image/jpeg',.68));previous=t
    const state=evaluate(data,command.task)
    show([...data]);verdict(state)
    if(!['running','waiting'].includes(state.status)){void finish();return}
   }
   if(v.ended||performance.now()-wall>15000){void finish();return}
   raf.current=requestAnimationFrame(tick)
  }
  tick()
 }
 const task=cmd?.task||{object:'red',bin:'blue'} as Task
 return <div className="workgrid">
 <section className="panel visual">
  <div className="row head"><h3>{saved?'Decision frame':mode==='camera'?'Live camera':mode==='test'?'Synthetic clip':mode==='video'?'File preview':'Set up the station'}</h3>{result?<StatusPill status={result.status}/>:<small>16:9 · LOCAL</small>}</div>
  <div className={'image capture '+(!mode&&!saved?'blank':'')}>
   <video ref={video} muted playsInline preload="auto" hidden={!!saved||!mode}/>
   {saved&&<img src={saved.frames?.at(-1)} alt="Last captured frame"/>}
   <Overlay guide path={samples} task={task} sample={samples.at(-1)} alert={result?.status==='block'}/>
   {recording&&<span className="rec"><b/>REC · {time(samples.at(-1)?.t||0)}</span>}
  </div>
  <div className="setup">
  {saved?<><h2>{titles[saved.result.status]}</h2><p>{saved.result.reason}</p>
    <button disabled={saving} className="primary" onClick={()=>open(saved)}>Review recording <ArrowRight/></button>
    <Speak task={saved.command.task} status={saved.result.status as Outcome} enabled={enabled} auto={speak}/>
  </>:<>
  {!recording&&<div className="source">
    <button className="secondary" onClick={()=>mode==='camera'?(release(),setMode(null)):setup()}><Camera/> {mode==='camera'?'Close camera':'Use camera'}</button>
    <label className="secondary"><Upload/> Choose video<input type="file" accept="video/*" onChange={e=>{const f=e.target.files?.[0];if(f)void setup(f);e.target.value=''}}/></label>
  </div>}
  {!recording&&<div className="examples"><span>Test without a camera</span><button onClick={()=>setup(undefined,'detour')}>Hidden detour</button><button onClick={()=>setup(undefined,'clean')}>Clean transfer</button></div>}
  {file&&<p>{file}</p>}
  {result&&<p className="notice">{result.reason}</p>}
  <h3>One move per take</h3>
  <ol><li>Fix an overhead camera. Align a matte red block with R1 and a green one with G1, on a neutral background.</li><li>Place the blue and gold landing zones under the guides. Confirm the task at right. Keep both blocks still for one second after starting.</li><li>Move one block and hold it in the bin for half a second. Avoid covering either block. Capture ends at the first decision or after 12 seconds.</li></ol>
  <p className="muted">Frames stay in this browser. Use consented footage. Video audio is ignored. Files are center-cropped to 16:9 and sampled in real time.</p>
  </>}
  </div>
 </section>
 <aside className="panel right form">
  <small>{parent?'RETRY OF '+parent.id.slice(0,7).toUpperCase():'TASK SETUP'}</small>
  <h2>What should move?</h2>
  <div className="switch wide">{['Local rules','Sarvam AI'].map((s,i)=><button key={i} disabled={busy||recording||!!saved||audio||(!enabled&&i===1)} className={model===!!i?'selected':''} onClick={()=>{choose(!!i);set(undefined);err('')}}>{s}</button>)}</div>
  <textarea aria-label="Transfer instruction" value={text} maxLength={240} disabled={recording||busy||audio||!!saved} onChange={e=>{set(undefined);type(e.target.value);err('')}}/>
  {model&&<><button disabled={!!saved||recording||busy} className="secondary" onClick={dictate}>{audio?<Square/>:<Mic/>}{audio?voice==='Listening'?'Finish speaking':'Cancel':'Speak instruction'}</button>
  {voice&&<p role="status">{voice} {partial}</p>}
  <p className="tiny">Saaras receives microphone audio. Sarvam 105B and Mayura receive the instruction text. Do not dictate personal details.</p></>}
  {!cmd?.task&&!saved&&<button className="primary" onClick={()=>parse(text.trim())} disabled={!text.trim()||audio||busy}><ScanLine/> {busy?'Parsing…':'Check instruction'}</button>}
  {error&&<p role="alert" className="warning">{error}</p>}
  {cmd?.task&&<>
    <TaskLine task={cmd.task}/>{cmd.gloss&&<p>{cmd.gloss}</p>}{cmd.warning&&<p className="warning">{cmd.warning}</p>}
    <p className="muted">{cmd.source} · Check both colors before you start. Edit the instruction if incorrect.</p>
    {enabled&&<label className="check"><input type="checkbox" checked={speak} disabled={recording||!!saved} onChange={e=>sound(e.target.checked)}/> Speak result with Bulbul</label>}
    {!saved&&(recording?<button className="primary stop" onClick={()=>complete.current()}><CircleStop/> End take</button>:<button className="primary" disabled={!mode} onClick={start}>Confirm &amp; start <ArrowRight/></button>)}
    {!mode&&!saved&&<p className="tiny">Choose a camera or video to continue.</p>}
  </>}
 </aside></div>
}
