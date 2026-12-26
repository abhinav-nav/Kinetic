import React, {useEffect, useRef, useState} from 'react'
import {ArrowDownToLine, BadgeCheck, CircleAlert, RefreshCw, ScanSearch} from 'lucide-react'
import {download, type Take} from './archive.ts'
import {time, titles} from './domain.ts'
import {blocks, type Sample} from './engine.ts'
import {auditTake, renderAuditFrame, type AuditReport} from './forensics.ts'
import {shiftThresholdPx} from './registration.ts'
import './audit.css'

type Props = {take: Take, onReport?: (v: AuditReport | null) => void,inspect?:(ms:number)=>void}
const labels={consistent:'Trace reproduced',inspect:'Inspect evidence',discrepancy:'Evidence mismatch'}

function Frame({take, report, index,split}:{take:Take,report:AuditReport,index:number,split:number|null}) {
  const el=useRef<HTMLCanvasElement>(null)
  const ref=useRef<HTMLCanvasElement>(null)
  const compare=split!==null
  useEffect(()=>{
    if(!compare)return
    const canvas=document.createElement('canvas')
    let active=true
    renderAuditFrame(canvas.getContext('2d')!,take,0).then(()=>{
      if(active)ref.current?.getContext('2d')?.drawImage(canvas,0,0,640,360)
    }).catch(()=>{if(active)fail(true)})
    return ()=>{active=false}
  },[take,compare])
  const [failed,fail]=useState(false)
  useEffect(()=>{
    let stopped=false
    const copy=document.createElement('canvas')
    const source=copy.getContext('2d')
    const target=el.current?.getContext('2d')
    if(!target||!source){fail(true);return}
    target.clearRect(0,0,640,360)
    fail(false)
    renderAuditFrame(source,take,index).then(()=>{
      if(!stopped)target.drawImage(copy,0,0,640,360)
    }).catch(()=>{if(!stopped)fail(true)})
    return ()=>{stopped=true}
  },[take,index])
  function boxes(sample: Sample, original:boolean){
    return blocks.map(k=>{
      const b=sample[k]
      if(!b)return null
      return <rect key={(original?'stored-':'decoded-')+k} x={(b.x-b.w/2)*640} y={(b.y-b.h/2)*360}
        width={b.w*640} height={b.h*360} stroke={original?'#ffe887':'#112e30'}
        strokeWidth={original?3:5} strokeDasharray={original?'8 5':undefined} fill="none" rx={3}/>
    })
  }
  return <div className="ka-frame">
    <canvas width={640} height={360} ref={el} aria-label={'Evidence at '+time(take.samples[index].t)}/>
    {failed?<span>Frame unavailable</span>:split!==null?<><canvas width={640} height={360} ref={ref}
      aria-label="First frame" style={{clipPath:'inset(0 '+(100-split)+'% 0 0)'}}/>
      <i className="ka-divider" style={{left:split+'%'}}/>
      <span className="ka-initial">First frame</span><span className="ka-current">Selected</span>
    </>:<svg viewBox="0 0 640 360" aria-hidden="true">
      {boxes(report.frames[index].sample,false)}{boxes(take.samples[index],true)}
    </svg>}
  </div>
}

function Findings({take, report,inspect}:{take:Take,report:AuditReport,inspect?:Props['inspect']}){
  const [i,select]=useState(report.focus)
  const [compare,toggle]=useState(false),[split,move]=useState(50)
  const f=report.frames[i]
  const after=report.frames.filter(x=>x.sample.t>report.reference.at).length
  const reg=report.registration,offset=f.background?.offset
  const state={stable:'Stable',shift:'Sustained shift',transient:'Brief shift',unknown:'Inconclusive'}[reg.state]
  const jump=(t:number)=>select(Math.max(0,report.frames.findLastIndex(x=>x.sample.t<=t)))
  const changed=report.frames.map((v,index)=>blocks.some(k=>v.match[k]==='conflict')?index:-1).filter(n=>n>=0)
  function next(){select(changed.find(x=>x>i)??changed[0])}
  return <>
    <div className="ka-summary">
      <div><small>PIXEL REPLAY</small><b>{titles[report.replay.status]}</b><span>{time(report.replay.at)} · recorded {time(report.reference.at)}</span></div>
      <div><small>CONFLICTS</small><b>{report.conflicts} / {report.frames.length} frames</b><span>{report.unobserved} with a block missing</span></div>
      <div><small>TRACK DRIFT · P95</small><b>{report.drift95===null?'No matches':(report.drift95*100).toFixed(1)+'%'}</b><span>Relative to recorded box</span></div>
      <div><small>STRESS TESTS</small><b>{report.stable} / {report.profiles.length} agree</b><span>{report.abstained} requested review</span></div>
    </div>
    {report.reference.status==='ready'&&<p className="ka-text">{after
     ?after+' later '+(after===1?'sample':'samples')+' over '+time(take.samples.at(-1)!.t-report.reference.at)+' checked after the recorded placement.'
     :'Recording ends at placement. No later frames are available to check.'}</p>}
    {report.findings.length>0?<div className="ka-findings">
      {report.findings.map(({at,reason,severity},j)=>
        <button key={j} onClick={()=>jump(at)} className={severity}><span>{time(at)}</span>{reason}</button>)}
    </div>:<p className="ka-text">Decoded geometry and decision agree within tolerance. Check the original instruction and clip before approving.</p>}
    <div className="ka-inspect">
      <div className="ka-location">
        <div className="row"><h3>Compare outlines</h3><span className="mono">Frame {i+1} · {time(f.sample.t)}</span></div>
        <Frame take={take} index={i} report={report} split={compare?split:null}/>
        {compare&&<input aria-label="First frame comparison divider" type="range" value={split} min={0} max={100} onChange={e=>move(+e.target.value)}/>}
        <div className="ka-key">{compare?<span>Slide to compare the mat edges</span>:<><span>━  Measured</span><span>┄  Recorded</span></>}
          <button aria-pressed={compare} onClick={()=>toggle(!compare)}>{compare?'Show outlines':'Compare first frame'}</button>
          {inspect&&<button onClick={()=>inspect(f.sample.t)}>Show in player ↑</button>}
          {changed.length>0&&<button onClick={next}>Next conflict →</button>}</div>
        <div className="ka-strip" title="Frame order, with red conflicts and orange gaps or visibility loss">
          {report.frames.map((x,n)=><i key={n} className={blocks.some(k=>x.match[k]==='conflict')?'mismatch':x.gap||!x.sample.red||!x.sample.green?'missing':''}/>)}
        </div>
        <input type="range" min={0} value={i} max={report.frames.length-1} onChange={e=>select(+e.target.value)}
          aria-label="Inspect evidence frame" aria-valuetext={'Frame '+(i+1)+' at '+time(f.sample.t)}/>
        <p className="ka-text">Red marks disagreement. Amber marks a gap or missing block. Each mark represents one sample.</p>
        <div className="ka-support">{blocks.map(k=><span key={k}>
          <b>{k==='red'?'Red':'Green'}</b> · {f.match[k]}{f.support[k]===null?'':' · '+Math.round(f.support[k]!*100)+'% color fill'}
        </span>)}</div>
        <div className={'ka-motion '+reg.state}>
          <div className="row"><h3>Mat alignment</h3><strong>{state}</strong></div>
          <div className="ka-graph" aria-hidden="true">{report.frames.map((frame,n)=>{
            const px=frame.background?.offset?.px
            return <i key={n} className={(px===undefined?'blank':px>=shiftThresholdPx?'shift':'')+(n===i?' selected':'')}
              style={{height:px===undefined?'100%':Math.min(100,6+px*4)+'%'}}/>
          })}</div>
          <div className="row"><span>{!i?'First frame':offset?'Δx '+offset.x+' · Δy '+offset.y+' px':'No reliable match'}</span>
           {reg.peakAt!==null&&<button onClick={()=>{jump(reg.peakAt!);toggle(true)}}>Peak {reg.peakPx} px · {time(reg.peakAt)} ↗</button>}</div>
          <p>{reg.measured} of {reg.comparisons} frames matched the first. {f.background&&<>{f.background.inliers} of {f.background.matches} matched points agree here. </>}Orange bars show shifts of 8 px or more. Gray means unmeasured.</p>
        </div>
      </div>
      <div className="ka-probes">
        <h3>Decision sensitivity</h3>
        <p className="ka-text">Each probe starts from the same decoded frames and recorded task. A change here calls for review.</p>
        {report.profiles.map(p=><div className="ka-probe" key={p.name}>
          <div>{p.name}<span>{p.count} frames</span></div>
          <div className={p.result.status!==report.replay.status?'ka-changed':''}>{titles[p.result.status]}<span>{time(p.result.at)}</span></div>
        </div>)}
        <p className="ka-text">Largest time gap {report.largestGapMs} ms · Longest identical sequence {time(report.repeatedMs)}. Static images can repeat naturally.</p>
        <button className="secondary" onClick={()=>download('visual-audit-'+take.id.slice(0,8)+'.json',JSON.stringify(report,null,2))}>
          <ArrowDownToLine/> Export audit
        </button>
      </div>
    </div>
    <p className="ka-text">The background check compares grayscale landmarks in a 640 × 360 view. It measures image motion and cannot distinguish a moving mat from a moving camera. The audit records positions and timings, omits audio and images, and cannot establish physical success.</p>
  </>
}

export function AuditPanel({take,onReport,inspect}:Props){
  const [report,save]=useState<AuditReport|null>(null)
  const [progress,update]=useState(0)
  const [failed,fail]=useState(false)
  const [run,retry]=useState(0)
  const callback=useRef(onReport)
  callback.current=onReport
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    fail(false);save(null);update(0);callback.current?.(null)
    auditTake(take,{signal,progress:n=>{if(!signal.aborted)update(n)}}).then(r=>{
      if(signal.aborted)return
      save(r);callback.current?.(r)
    }).catch(()=>{if(!signal.aborted){fail(true);callback.current?.(null)}})
    return ()=>controller.abort()
  },[take,run])
  const ready=report&&report.id===take.id?report:null
  const level=ready?.level??(failed?'discrepancy':'pending')
  return <section className="panel ka" aria-label="Visual evidence audit">
    <div className="row ka-title">
      <div><small>LOCAL VERIFICATION</small><h2>Visual evidence audit</h2></div>
      <div className={'ka-grade '+level} role="status">
        {ready?.level==='consistent'?<BadgeCheck/>:failed||ready?<CircleAlert/>:<ScanSearch/>}
        {ready?labels[ready.level]:failed?'Unable to verify':'Reading pixels · '+Math.round(progress*100)+'%'}
      </div>
    </div>
    <p className="ka-text">{take.origin==='fixture'?'Regenerated simulation':take.origin==='test'?'Synthetic video · decoded JPEGs':'Decoded JPEGs'} · The tracker starts fresh on each frame. It uses the recorded instruction and timestamps.</p>
    {failed?<div className="ka-fail"><p>Some evidence could not be decoded. Hold this take, check the original file and try again.</p>
      <button className="secondary" onClick={()=>retry(run+1)}><RefreshCw/> Retry audit</button></div>:
      ready?<Findings key={ready.id} take={take} report={ready} inspect={inspect}/>:<progress aria-label="Frames decoded" max={1} value={progress}/>}
  </section>
}
export default AuditPanel
