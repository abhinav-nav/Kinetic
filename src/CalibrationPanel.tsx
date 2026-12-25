import React,{useEffect,useMemo,useRef,useState} from 'react'
import {Check,RotateCcw,Undo2,X} from 'lucide-react'
import {blocks,bins,homes,overlap,tracker} from './engine.ts'
import {homography,makeCalibration,project,rectify,type Calibration,type Point} from './calibration.ts'
import './calibration.css'

type Props={
  frame:string
  initial?:Calibration|null
  onApply:(cal:Calibration|null)=>void
  onCancel:()=>void
}

const names=['Top left','Top right','Bottom right','Bottom left']
const clamp=(n:number)=>Math.max(0,Math.min(1,n))
const xy=(p:Point)=>[640*p.x,360*p.y].join(',')
const grid=[.2,.4,.6,.8]

export function CalibrationPanel({frame,initial,onApply,onCancel}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const image=useRef<HTMLImageElement>(null)
  const preview=useRef<HTMLCanvasElement>(null)
  const dragging=useRef<number|null>(null)
  const [points,mark]=useState<Point[]>(()=>initial?.corners??[])
  const [selected,select]=useState(0)
  const [pixels,setPixels]=useState<ImageData>()
  const [loadError,fail]=useState(false)
  const [matches,report]=useState(0)

  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  const computed=useMemo(()=>{
    if(points.length!==4)return null
    try{
      const cal=makeCalibration(points)
      return {valid:true as const,cal,...homography(cal)}
    }catch(error){return {valid:false as const,message:(error as Error).message}}
  },[points])

  function ready(){
    try{
      const canvas=document.createElement('canvas')
      canvas.width=640;canvas.height=360
      const ctx=canvas.getContext('2d')!
      ctx.drawImage(image.current!,0,0,640,360)
      setPixels(ctx.getImageData(0,0,640,360))
    }catch{fail(true)}
  }
  useEffect(()=>{
    if(!computed?.valid||!preview.current||!pixels)return
    const corrected=rectify(pixels,computed.cal)
    preview.current.getContext('2d')!.putImageData(corrected,0,0)
    const sample=tracker(640,360)(corrected,0)
    report(blocks.filter(k=>sample[k]&&overlap(sample[k]!,homes[k])>.75).length)
  },[computed,pixels])

  function change(i:number,p:Point){
    mark(prev=>prev.map((q,j)=>i===j?p:q))
  }
  const position=(event:React.PointerEvent<HTMLDivElement>)=>{
    const rect=event.currentTarget.getBoundingClientRect()
    return {x:clamp((event.clientX-rect.left)/rect.width),y:clamp((event.clientY-rect.top)/rect.height)}
  }
  function start(event:React.PointerEvent<HTMLDivElement>){
    if(!pixels||event.button!==0||!event.isPrimary)return
    const p=position(event)
    const rect=event.currentTarget.getBoundingClientRect()
    let index=points.findIndex(q=>Math.hypot((q.x-p.x)*rect.width,(q.y-p.y)*rect.height)<16)
    if(index===-1){
      if(points.length<4){index=points.length;mark([...points,p])}
      else{index=selected;change(index,p)}
    }
    select(index);dragging.current=index
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus({preventScroll:true})
  }
  function key(event:React.KeyboardEvent<HTMLDivElement>){
    if(!pixels)return
    const p=points[selected]
    if((event.key==='Enter'||event.key===' ')&&points.length<4){
      event.preventDefault()
      const presets=[{x:.1,y:.1},{x:.9,y:.1},{x:.9,y:.9},{x:.1,y:.9}]
      select(points.length);mark([...points,presets[points.length]])
      return
    }
    if(!p||!['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(event.key))return
    event.preventDefault()
    const delta=event.shiftKey?8:1
    const dx=event.key==='ArrowLeft'?-delta:event.key==='ArrowRight'?delta:0
    const dy=event.key==='ArrowUp'?-delta:event.key==='ArrowDown'?delta:0
    change(selected,{x:clamp(p.x+dx/640),y:clamp(p.y+dy/360)})
  }

  return <dialog ref={dialog} className="kt-cal" aria-labelledby="kt-cal-title" onCancel={event=>{event.preventDefault();onCancel()}}>
    <div className="row">
      <div><small>STATION GEOMETRY</small><h2 id="kt-cal-title">Calibrate the work surface</h2></div>
      <button type="button" className="icon" onClick={onCancel} aria-label="Close calibration"><X/></button>
    </div>
    <p>Use a flat 16∶9 mat. Mark its four outer corners clockwise from the top left. Leave the camera fixed.</p>
    <div className="kt-cal-layout">
      <div>
        <div className="kt-cal-image" tabIndex={0} role="group" aria-label="Frozen camera frame" aria-describedby="kt-cal-help"
          onPointerDown={start}
          onPointerMove={event=>{if(event.isPrimary&&dragging.current!==null)change(dragging.current,position(event))}}
          onLostPointerCapture={()=>{dragging.current=null}}
          onPointerUp={()=>{dragging.current=null}}
          onPointerCancel={()=>{dragging.current=null}}
          onKeyDown={key}>
          <img ref={image} alt="" src={frame} draggable={false} onLoad={ready} onError={()=>fail(true)}/>
          <svg viewBox="0 0 640 360" aria-hidden="true">
            {computed?.valid&&grid.map(n=><g key={n} stroke="#e9ffd4" strokeWidth="1" strokeDasharray="4 4" opacity=".83">
              <polyline points={[{x:0,y:n},{x:1,y:n}].map(p=>xy(project(computed.H,p))).join(' ')}/>
              <polyline points={[{x:n,y:0},{x:n,y:1}].map(p=>xy(project(computed.H,p))).join(' ')}/>
            </g>)}
            {points.length>=2&&<polyline points={[...points,...(points.length===4?[points[0]]:[])].map(xy).join(' ')}
              fill="none" stroke={computed&&!computed.valid?'#ff734e':'#c3ff8e'} strokeWidth={2.3}/>}
            {points.map((p,i)=><g key={i} transform={'translate('+xy(p)+')'}>
              <circle r={6} fill={i===selected?'#c3ff8e':'#fff'} stroke="#10282c" strokeWidth={2}/>
              <path d="M-9 0H9 M0 -9V9" stroke="#10282c" strokeWidth={1.3}/>
              <g transform={'translate('+(p.x>.9?-19:19)+','+(p.y>.9?-19:19)+')'}>
                <circle r={12} fill="#10282c" stroke={i===selected?'#c3ff8e':'white'} strokeWidth={1.5}/>
                <text textAnchor="middle" y="5" fontSize="14" fontWeight="bold" fill="white">{i+1}</text>
              </g>
            </g>)}
          </svg>
        </div>
        <div className="kt-cal-points">{names.map((name,i)=><button key={name} type="button" disabled={!points[i]} aria-pressed={!!points[i]&&selected===i}
          onClick={()=>{select(i);dialog.current?.querySelector<HTMLElement>('.kt-cal-image')?.focus()}}>
          <span>{i+1}</span>{name}</button>)}
        </div>
        <div className="row">
          <small aria-live="polite">{points.length<4?'NEXT · '+names[points.length].toUpperCase():'EDIT · '+names[selected].toUpperCase()}</small>
          <div className="kt-cal-group">
            <button type="button" className="sub" disabled={!points.length} onClick={()=>{mark(points.slice(0,-1));select(Math.max(0,points.length-2))}}><Undo2/>Undo</button>
            <button type="button" className="sub" disabled={!points.length} onClick={()=>{mark([]);select(0)}}><RotateCcw/>Reset</button>
          </div>
        </div>
        <p id="kt-cal-help" className="tiny">Drag a marker to move it. With the frame focused, press Enter to add a marker and arrow keys to adjust by a pixel. Hold Shift for eight pixels.</p>
      </div>
      <div className="kt-cal-readout">
        <small>RECTIFIED VIEW</small>
        <div className="kt-cal-preview">
          {computed?.valid&&pixels?<><canvas width="640" height="360" ref={preview} aria-label="Rectified station preview"/>
          <svg viewBox="0 0 640 360" aria-hidden="true">
            {Object.entries({...homes,...bins}).map(([key,b],i)=><g key={key}>
              <rect x={(b.x-b.w/2)*640} y={(b.y-b.h/2)*360} width={b.w*640} height={b.h*360} rx={5}
                stroke={['#ffa19b','#87ffcd','#a1c6ff','#ffdc83'][i]} strokeWidth={4} fill="none"/>
              <text x={b.x*640} y={(b.y-b.h/2)*360-9} textAnchor="middle" fontSize={21} fill="white" stroke="#10282c" strokeWidth={4} paintOrder="stroke">{key.toUpperCase()}</text>
            </g>)}
          </svg></>:<span>{loadError?'Frame unavailable':points.length+' of 4 corners'}</span>}
        </div>
        {loadError?<p className="warning" role="alert">Cannot read the frozen frame. Close this panel and reopen the video.</p>:
          computed&&!computed.valid?<p className="warning" role="alert">{computed.message}</p>:
          computed?.valid&&pixels?<div aria-live="polite">
            <div className="row"><span>Frame coverage</span><strong>{(computed.coverage*100).toFixed(1)}%</strong></div>
            <div className="row"><span>Area scale range</span><strong>{computed.scaleRatio.toFixed(2)}×</strong></div>
            <div className="row"><span>Blocks at home</span><strong>{matches} / 2</strong></div>
            <p className={matches===2?'kt-cal-ok':'warning'}>{matches===2?'Both start positions detected. Confirm the bins align with the guides.':'Check the guides and move both blocks into their home zones before recording.'}</p>
          </div>:<p>The preview will show the overhead view. Check that the start zones and destination outlines match your setup.</p>}
      </div>
    </div>
    <div className="kt-cal-footer">
      <button type="button" className="sub" onClick={()=>onApply(null)}>Use full frame</button>
      <div className="kt-cal-group">
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
        <button type="button" className="primary" disabled={!computed?.valid||!pixels||loadError} onClick={()=>{if(computed?.valid)onApply(computed.cal)}}><Check/>Apply calibration</button>
      </div>
    </div>
  </dialog>
}

export default CalibrationPanel
