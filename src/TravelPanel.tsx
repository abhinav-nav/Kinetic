import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {ArrowUpRight,ChevronLeft,ChevronRight,Download,FileCheck2,X} from 'lucide-react'
import {download} from './archive.ts'
import {digest} from './fileDigest.ts'
import {waitForVideo} from './cropEvidence.ts'
import type {Camera,Field,FieldResult} from './field.ts'
import {isBefore,limits,timingJSON,timingMethod,verifyTiming,type TimedGrip,type Timing} from './gripTiming.ts'
import {wristCrop} from './recordingLayout.ts'
import {repeatedGrips,repeatEvidence,repeatJSON,verifyRepeats} from './imageRepeats.ts'
import './travel.css'
import './imageRepeats.css'

type Props={data:FieldResult,audit:Timing,episode:number,row:number,stop:()=>void,go:(id:number,n:number,other?:number,axis?:number)=>void,repeatCue?:boolean}
const percent=(v:number)=>Math.round(v*100)+'%'
const fmt=(n:number)=>Number(n.toFixed(4)).toString()
const frame=(n:number)=>'F'+n
const groupName=(r:TimedGrip)=>'Episode '+r.episode+' · Grip '+(r.order+1)
const rangeFraction=(r:TimedGrip)=>r.travel.reason?undefined:r.travel.range?.fraction

// Each set of three images shares a single verified video. Never use the
// preceding episode's pixels while seeking, including when a file changes.
function useVerifiedClip(field:Field,cam:Camera){
 const [resource,set]=useState<{src?:string,failed?:boolean}>({})
 useEffect(()=>{
  const stop=new AbortController()
  let url=''
  async function load(){
   let clip:Blob|undefined=field.files?.get(cam.file)
   if(!clip&&field.key){
    const r=await fetch('/assets/'+cam.file,{signal:stop.signal,redirect:'error'})
    if(!r.ok)throw Error()
    clip=await r.blob()
   }
   if(!clip||clip.size>64*1024**2||await digest(await clip.arrayBuffer())!==cam.sha256)throw Error()
   if(stop.signal.aborted)return
   url=URL.createObjectURL(clip.slice(0,clip.size,'video/mp4'))
   set({src:url})
  }
  void load().catch(()=>{if(!stop.signal.aborted)set({failed:true})})
  return ()=>{stop.abort();if(url)URL.revokeObjectURL(url)}
 },[field,cam])
 return resource
}

function Still({src,fps,n,crop}:{src:string,fps:number,n:number,crop:boolean}){
 const ref=useRef<HTMLVideoElement>(null)
 const [state,show]=useState<'loading'|'verified'|'invalid'>('loading')
 useEffect(()=>{
  const video=ref.current!
  const stop=new AbortController()
  const timer=window.setTimeout(()=>{
   void waitForVideo(video,stop.signal,n,fps).then(()=>{
    if(!stop.signal.aborted)show('verified')
   }).catch(()=>{if(!stop.signal.aborted)show('invalid')})
   video.src=src
  },45)
  return ()=>{clearTimeout(timer);stop.abort();video.removeAttribute('src');video.load()}
 },[src,fps,n])
 const w=ref.current?.videoWidth??0,h=ref.current?.videoHeight??0,c=wristCrop
 const x=w*c.x,y=h*c.y,width=w*c.width,height=h*c.height
 return <>
  <video ref={ref} playsInline muted preload="auto" data-frame={n} data-ready={state==='verified'} aria-hidden="true"/>
  {crop&&state==='verified'&&w>0&&<svg className="gt-region" viewBox={'0 0 '+w+' '+h} aria-hidden="true">
   <path fill="#02101c65" fillRule="evenodd" d={'M0 0H'+w+'V'+h+'H0Z M'+x+' '+y+'h'+width+'v'+height+'h-'+width+'Z'}/>
   <rect x={x} y={y} width={width} height={height} stroke="white" strokeDasharray="5 3" strokeWidth="1.3" vectorEffect="non-scaling-stroke" fill="none"/>
  </svg>}
  {state!=='verified'&&<span>{state==='invalid'?'Frame unavailable':'Seeking…'}</span>}
 </>
}

function Compare({data,audit,item,open}:{data:FieldResult,audit:Timing,item:TimedGrip,open:(n:number)=>void}){
 const {field,report}=data
 const {pack}=field
 const index=pack.episodes.findIndex(e=>e.id===item.episode)
 const cam=pack.episodes[index].cameras[audit.wrist]
 const clip=useVerifiedClip(field,cam)
 const samples=report.episodes[index].samples
 const value=(n:number)=>samples[n].state![audit.gripperState]!
 const {wrist,close,travel,open:release}=item
 const {half,late,reason,range}=travel
 const marked=!!item.image.clef
 const begin=Math.max(0,close-timingMethod.history)
 const finish=Math.min(release,close+timingMethod.lookahead)
 const [at,seek]=useState(late??finish)
 const [crop,highlight]=useState(true)
 const portion=rangeFraction(item)
 const name=marked?'Clef frame':'Wrist sample'
 const difference=late===null?0:late-wrist
 const values=samples.slice(begin,finish+1).map(s=>s.state![audit.gripperState]!)
 const low=Math.min(...values),high=Math.max(...values)
 const x=(n:number)=>1000*(n-begin)/(finish-begin)
 const y=(v:number)=>high===low?50:8+84*(high-v)/(high-low)
 const points=values.map((v,i)=>x(begin+i)+','+y(v)).join(' ')
 function image(label:string,n:number,focus=false){
  return <button className="gt-still" disabled={!!clip.failed} data-focus={focus} aria-label={'Open '+label+' '+frame(n)+' in review'} onClick={()=>open(n)}>
   <div>{clip.src?<Still key={n} crop={focus&&crop} src={clip.src} fps={pack.fps} n={n}/>:<span>{clip.failed?'Check file':'Verifying…'}</span>}</div>
   <b>{label}<ArrowUpRight/></b>
   <small>{frame(n)} <span>· State {fmt(value(n))}</span></small>
  </button>
 }
 return <>
  <div className="gt-stat" data-limited={!!reason} role="status">
   {reason?<><strong>Limited signal</strong><p>{limits[reason]} Check the recording directly.</p></>:
    <><strong>{percent(portion!)}</strong><p>of observed travel at the {marked?'Clef':'selected'} frame.
     {difference===0?' This frame marks the 90% crossing.':
      ' The 90% crossing came '+Math.abs(difference)+' '+(Math.abs(difference)===1?'frame':'frames')+(difference>0?' later':' earlier')+
       ' ('+(Math.abs(difference)/pack.fps).toFixed(2)+'\u00a0s).'}</p></>}
  </div>
  <div className="gt-stills">
   {image(audit.binary?'Close command':'Estimated close',close)}
   {image(name,wrist,true)}
   {image(at===late?'90% travel':at===half?'50% travel':at===release?(audit.binary?'Open command':'Estimated open'):'Selected sample',at)}
  </div>
  {clip.failed&&<p role="alert">The wrist clip could not be verified. Reopen the original recording.</p>}
  <div className="gt-signal">
   <div className="gt-readout">
    <b>Measured gripper state</b>
    <output htmlFor="gt-scrubber">{frame(at)} · {fmt(value(at))}</output>
   </div>
   <div className="gt-chart">
    <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
     {range&&[.5,.9].map(level=><line key={level} x1={0} x2={1000} y1={y(range.high-level*(range.high-range.low))}
      y2={y(range.high-level*(range.high-range.low))} stroke="#cdd6df" strokeDasharray="4 3"/>)}
     <line x1={x(close)} x2={x(close)} y1="0" y2="100" stroke="#525c68" strokeDasharray="3 3"/>
     <polyline points={points} stroke="#226fc2" strokeWidth="2" fill="none"/>
     <line x1={x(wrist)} x2={x(wrist)} y1="0" y2="100" stroke="#2769ba" strokeWidth="1.5"/>
    </svg>
    {[wrist,at].map((n,i)=><i key={i} style={{left:x(n)/10+'%',top:y(value(n))+'%'}}/>)}
    <input id="gt-scrubber" type="range" aria-label="Compare wrist frame" min={begin} max={finish} value={at}
     aria-valuetext={frame(at)+' · measured state '+fmt(value(at))} onChange={e=>seek(+e.currentTarget.value)}/>
   </div>
   <div className="gt-ticks"><span>{frame(begin)}</span><span style={{left:'clamp(30%,'+x(wrist)/10+'%,70%)'}}>{name} · {frame(wrist)}</span><span>{frame(finish)}</span></div>
  </div>
  <div className="gt-jumps">
   <span>Compare</span>
   {half!==null&&<button aria-pressed={at===half} onClick={()=>seek(half)}>50% · {frame(half)}</button>}
   {late!==null&&<button aria-pressed={at===late} onClick={()=>seek(late)}>90% · {frame(late)}</button>}
   <button disabled={!!clip.failed} onClick={()=>open(release)}>{audit.binary?'Open':'Est. open'} · {frame(release)} <ArrowUpRight/></button>
  </div>
  <div className="gt-options">
   <label><input type="checkbox" checked={crop} onChange={e=>highlight(e.target.checked)}/>{marked?'Show Clef crop':'Show wrist region'}</label>
   <p>Scrub to change the third image. Select a frame to open it in review.</p>
  </div>
  <details className="gt-method">
   <summary>How to read this measurement</summary>
   <p>{audit.binary?'Command edges define the interval.':'Kinetic estimates one interval from the strongest qualifying valley in the command trace. The measured position may start changing earlier.'} The blue line tracks recorded state. The vertical blue marker locates the wrist frame. {marked?'Clef used a crop of the middle image. The other frames are for inspection.':'Kinetic selected the middle frame from the command interval. This view works without labels and sends no images to a model.'}</p>
   <p>The outline shows the wrist crop used by the supported labelling profiles. Encoder rounding can move its edges slightly. {item.image.clef&&<>Clef predicted <b>{item.image.clef.color}</b> at {frame(wrist)}.</>}</p>
   <p>For each interval Kinetic takes the highest three-sample median in up to 15 frames before closing, then the lowest in the first 45 samples before opening. The 50% and 90% points each require three consecutive samples beyond the threshold. Short, shallow or unstable signals can leave a crossing unresolved.</p>
   {range&&<p>Reference high {fmt(range.high)} · low {fmt(range.low)} · wrist sample {fmt(range.atImage)}. The percentage measures progress between these values. A sample outside the range can fall below 0% or above 100%.</p>}
   <p>The camera numbers are episode frames at {pack.fps} Hz. The source wrist file starts this episode at F{cam.first}. Travel alone cannot establish contact, task success or a clock error.</p>
  </details>
 </>
}

function RepeatedSample({data,audit,item,open}:{data:FieldResult,audit:Timing,item:TimedGrip,open:(n:number,camera?:number,axis?:number)=>void}){
 const {field}=data
 const index=field.pack.episodes.findIndex(e=>e.id===item.episode)
 const cam=field.pack.episodes[index].cameras[audit.wrist]
 const media=useVerifiedClip(field,cam)
 const {first,last,sample,next,other,clef,actionChanges,stateChanges,channels}=repeatEvidence(data,audit,item)
 const rows=last.frame-first.frame+1
 const imageName=clef?'Clef frame':'Wrist sample'
 const points=[{title:'First match',point:first},{title:imageName,point:sample},
  ...(sample.frame===last.frame?[]:[{title:'Last match',point:last}]),...(next?[{title:'Next change',point:next}]:[])]
 function picture(title:string,n:number,focus=false){
  return <button className="gt-still" disabled={!media.src} data-focus={focus} aria-label={'Open '+title+' '+frame(n)+' in review'} onClick={()=>open(n)}>
   <div>{media.src?<Still key={n} crop={focus} src={media.src} fps={field.pack.fps} n={n}/>:<span>{media.failed?'Check file':'Verifying…'}</span>}</div>
   <b>{title}<ArrowUpRight/></b>
   <small>{frame(n)} <span>· Source {cam.first+n}</span></small>
  </button>
 }
 function change(channel:typeof channels[number],kind:'action'|'state'){
  const reading=channel[kind],p=reading?.peak
  if(!reading)return '—'
  if(!p)return '0'
  const name=channel.name.replace(/\.pos$/,'').replaceAll('_',' ')
  const delta=Math.abs(p.delta)<0.0001?p.delta.toExponential(2):fmt(p.delta)
  return <button disabled={!media.src} onClick={()=>open(p.frame,undefined,channel.axis)}
   title={p.from+' → '+p.to+' · '+reading.count+' changes'}
   aria-label={'Inspect '+name+' '+kind+' change at '+frame(p.frame)}>
   {p.delta>0?'+':''}{delta} <span>F{p.frame}</span>
  </button>
 }
 function changes(n:number|null){return n===null?'Unknown':n+' of '+(rows-1)+' steps'}
 return <section className="ir-panel" aria-label="Repeated wrist image">
  <div className="ir-intro">
   <h3>Same wrist image from {frame(first.frame)} to {frame(last.frame)}</h3>
   <p>{clef?'Sarvam Clef used':'Kinetic selected'} {frame(sample.frame)}, source frame {sample.sourceFrame}. All {rows} samples have identical decoded wrist pixels{next?'. The image changes at '+frame(next.frame)+'.':'. This run reaches the end of the episode.'}</p>
  </div>
  <div className="gt-stills">
   {picture('First match',first.frame)}
   {picture(imageName,sample.frame,true)}
   {next?picture('Next change',next.frame):last.frame!==sample.frame?picture('Last match',last.frame):null}
  </div>
  {media.failed&&<p role="alert">The wrist clip could not be verified. Reopen the original recording.</p>}
  <p className="ir-help">Select a frame to inspect the camera and trace together. The table shows the gripper channels.</p>
  <table><thead><tr><th>Sample</th><th>Frame</th><th>Action</th><th>State</th></tr></thead>
   <tbody>{points.map(({title,point:p})=><tr key={p.frame} data-selected={p===sample}>
    <th scope="row">{title}</th>
    <td><button disabled={!media.src} aria-label={'Inspect gripper at '+frame(p.frame)} onClick={()=>open(p.frame)}>{frame(p.frame)} <ArrowUpRight/></button></td>
    <td>{p.action===null?'—':fmt(p.action)}</td><td>{p.state===null?'—':fmt(p.state)}</td>
   </tr>)}</tbody>
  </table>
  <div className="ir-counts">
   <b>While the image repeated</b><span>Across all channels</span>
   <span>Command changed</span><strong>{changes(actionChanges)}</strong>
   <span>Measured state changed</span><strong>{changes(stateChanges)}</strong>
  </div>
  {channels.length>0&&<details className="ir-channels">
   <summary>Inspect {channels.length} changed {channels.length===1?'channel':'channels'}</summary>
   <p className="ir-help">The largest step in each channel appears in its recorded units, with the sign of the change. Select a value to inspect the end of that step on the trace.</p>
   <table><thead><tr><th>Channel</th><th>Action Δ</th><th>State Δ</th></tr></thead>
    <tbody>{channels.map(c=><tr key={c.axis}><th scope="row">{c.name.replace(/\.pos$/,'').replaceAll('_',' ')}</th>
     <td>{change(c,'action')}</td><td>{change(c,'state')}</td></tr>)}</tbody>
   </table>
  </details>}
  {other&&<button className="ir-other" onClick={()=>open(sample.frame,other.camera)}>
   <span>The {other.view} view {other.repeats?'also repeats':'changes'} at {frame(sample.frame)}. Compare both cameras</span><ArrowUpRight/>
  </button>}
  <p className="ir-help">A repeat compares decoded source pixels. Compressed previews may differ. An identical image alone cannot show a fault or a wrong label. Training eligibility stays unchanged.</p>
 </section>
}

function ReportFiles({data,audit,repeats}:{data:FieldResult,audit:Timing,repeats?:number}){
 const picker=useRef<HTMLInputElement>(null)
 const [busy,lock]=useState(false)
 const [notice,set]=useState<{error:boolean,text:string}>()
 const {measured,intervals,beforeHalf,limited}=audit.summary
 async function run(file?:File){
  if(busy)return
  lock(true);set(undefined)
  try{
   if(file){
    const match=await (repeats?verifyRepeats:verifyTiming)(data,file)
    set({error:!match,text:match?'Exact match for all '+intervals+' intervals.':'Report differs. Check the selected recording, label run and original JSON file.'})
   }else if(repeats)download('kinetic-wrist-repeats.json',await repeatJSON(data))
   else download('kinetic-grip-timing.json',await timingJSON(data))
  }catch{set({error:true,text:'Unable to read the report. Reopen the original folder and retry.'})}
  finally{lock(false)}
 }
 return <div className="gt-files">
  <div><b>All {intervals} {intervals===1?'grip':'grips'}</b>
   <span>{repeats?repeats+' repeated wrist samples':measured?beforeHalf+' of '+measured+' images before 50% travel':'No measured crossings'}{!repeats&&limited?' · '+limited+' limited':''}</span></div>
  <div className="gt-actions">
   <button onClick={()=>void run()} disabled={busy}><Download/> {repeats?'Repeat JSON':'Timing JSON'}</button>
   <button onClick={()=>picker.current?.click()} disabled={busy}><FileCheck2/> Verify file</button>
   <input ref={picker} type="file" hidden aria-label={repeats?'Repeat report':'Timing report'} accept=".json" onChange={e=>{
    const file=e.target.files?.[0];e.target.value='';if(file)void run(file)
   }}/>
  </div>
  {notice&&<p role={notice.error?'alert':'status'}>{notice.text}</p>}
 </div>
}

type Scope='all'|'before'|'limited'|'repeats'
function Inspector({data,audit,initial,close,go,repeatCue}:{repeatCue?:boolean,data:FieldResult,audit:Timing,initial:TimedGrip,close:()=>void,go:Props['go']}){
 const dialog=useRef<HTMLDialogElement>(null)
 const repeats=repeatedGrips(data,audit)
 const [scope,filter]=useState<Scope>(repeatCue?'repeats':'all')
 const [item,choose]=useState(initial)
 const list=(s:Scope)=>s==='all'?audit.rows:s==='repeats'?[...repeats]:audit.rows.filter(s==='before'?isBefore:r=>!!r.travel.reason)
 const visible=list(scope),index=visible.indexOf(item)
 const {summary}=audit
 useEffect(()=>{
  const el=dialog.current!
  el.showModal()
  return ()=>el.close()
 },[])
 return createPortal(<dialog ref={dialog} className="gt-dialog" aria-label="Grip timing" onCancel={close}>
  <header><h2>Grip timing</h2><span>{audit.binary?'UR5':'SO-101'} · {item.image.camera} · {data.field.pack.fps} Hz</span><button onClick={close} aria-label="Close grip timing"><X/></button></header>
  <div className="gt-controls">
   <select aria-label="Filter grips" value={scope} onChange={e=>{
    const next=e.target.value as Scope
    const group=list(next)
    if(group.length){filter(next);if(!group.includes(item))choose(group[0])}
   }}>
    <option value="all">All grips · {summary.intervals}</option>
    <option value="before" disabled={!summary.beforeHalf}>Image before 50% · {summary.beforeHalf}</option>
    {!!repeats.size&&<option value="repeats">Repeated wrist · {repeats.size}</option>}
    <option value="limited" disabled={!summary.limited}>Limited signal · {summary.limited}</option>
   </select>
   <div>
    <button aria-label="Previous grip" disabled={index<=0} onClick={()=>choose(visible[index-1])}><ChevronLeft/></button>
    <select aria-label="Grip interval" value={index} onChange={e=>choose(visible[+e.target.value])}>
     {visible.map((row,i)=><option key={i} value={i}>{groupName(row)}</option>)}
    </select>
    <button aria-label="Next grip" disabled={index>=visible.length-1} onClick={()=>choose(visible[index+1])}><ChevronRight/></button>
   </div>
  </div>
  {scope==='repeats'?<RepeatedSample key={item.episode+':'+item.order} item={item} data={data} audit={audit} open={(n,k,axis)=>{close();go(item.episode,n,k,axis)}}/>:<>
   {repeats.has(item)&&<button className="ir-open" onClick={()=>filter('repeats')}>Wrist image repeats at {frame(item.wrist)} · Inspect source frames <ArrowUpRight/></button>}
   <Compare key={item.episode+':'+item.order} item={item} data={data} audit={audit} open={n=>{close();go(item.episode,n)}}/>
  </>}
  <ReportFiles key={scope==='repeats'?'repeats':'timing'} data={data} audit={audit} repeats={scope==='repeats'?repeats.size:undefined}/>
 </dialog>,document.body)
}

export function TravelPanel({data,audit,episode,row,stop,go,repeatCue}:Props){
 const [initial,set]=useState<TimedGrip>()
 const items=audit.rows.filter(r=>r.episode===episode)
 const [first,...others]=repeatCue?items.filter(r=>data.field.pack.episodes.find(e=>e.id===episode)?.cameras[audit.wrist].repeats.includes(r.wrist)):items
 if(repeatCue&&!first)return null
 const current=others.reduce((best,r)=>row>=r.close?r:best,first)
 const fraction=current&&rangeFraction(current)
 const caption=!current?'No interval':fraction===undefined?'Limited signal':percent(fraction)+' at '+frame(current.wrist)
 return <>
  {repeatCue?<button className="ir-open" onClick={()=>{stop();set(current)}}>Wrist image repeats at {frame(current.wrist)} <ArrowUpRight/></button>:
  <button className="gt-trigger" aria-label="Grip timing" title={caption+' · Compare wrist frames with measured gripper state'}
   onClick={()=>{stop();set(current??audit.rows[0])}}>Grip timing <small>{caption}</small><ArrowUpRight/></button>}
  {initial&&<Inspector repeatCue={repeatCue} initial={initial} data={data} audit={audit} go={go} close={()=>set(undefined)}/>}
 </>
}
