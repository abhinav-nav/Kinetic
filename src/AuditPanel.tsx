import React, {useEffect, useRef, useState} from 'react'
import {ArrowDownToLine, BadgeCheck, CircleAlert, RefreshCw, ScanSearch} from 'lucide-react'
import {download, type Take} from './archive.ts'
import {time, titles} from './domain.ts'
import {blocks, type Sample} from './engine.ts'
import {auditTake, renderAuditFrame, type AuditReport} from './forensics.ts'
import './audit.css'

type Props = {take: Take, onReport?: (v: AuditReport | null) => void}
const labels={consistent:'Trace reproduced',inspect:'Inspect evidence',discrepancy:'Evidence mismatch'}

function Frame({take, report, index}:{take:Take,report:AuditReport,index:number}) {
  const el=useRef<HTMLCanvasElement>(null)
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
    {failed?<span>Frame unavailable</span>:<svg viewBox="0 0 640 360" aria-hidden="true">
      {boxes(report.frames[index].sample,false)}{boxes(take.samples[index],true)}
    </svg>}
  </div>
}

function Findings({take, report}:{take:Take,report:AuditReport}){
  const [i,select]=useState(report.focus)
  const f=report.frames[i]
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
    {report.findings.length>0?<div className="ka-findings">
      {report.findings.map(({at,reason,severity},j)=>
        <button key={j} onClick={()=>jump(at)} className={severity}><span>{time(at)}</span>{reason}</button>)}
    </div>:<p className="ka-text">Decoded geometry and decision agree within tolerance. Check the original instruction and clip before approving.</p>}
    <div className="ka-inspect">
      <div className="ka-location">
        <div className="row"><h3>Compare outlines</h3><span className="mono">Frame {i+1} · {time(f.sample.t)}</span></div>
        <Frame take={take} index={i} report={report}/>
        <div className="ka-key"><span>━  Measured</span><span>┄  Recorded</span>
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
    <p className="ka-text">This local check measures agreement with saved evidence. It cannot verify who recorded it, detect all edits or establish physical success. The report contains positions and timings, without image or audio files.</p>
  </>
}

export function AuditPanel({take,onReport}:Props){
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
      ready?<Findings key={ready.id} take={take} report={ready}/>:<progress aria-label="Frames decoded" max={1} value={progress}/>}
  </section>
}
export default AuditPanel
