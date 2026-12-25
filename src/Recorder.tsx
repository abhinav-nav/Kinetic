import {readTake} from './storage.ts'
import React,{useEffect,useState} from 'react'
import {download,pack,type Take} from './archive.ts'
import {Evidence,shortId} from './view.tsx'
import {ArrowRight,Download,Link2,ShieldAlert,Upload} from 'lucide-react'
import {post} from './speech.ts'
import source from '../scripts/robotics/example/index.csv?raw'
import file from '../scripts/robotics/example/synthetic-export.json?raw'
import sync from '../scripts/robotics/example/anchors.json'
import './recorder.css'
const example:Take=JSON.parse(file).take
type Pair={sample:number,kinetic_ms:number,recorder_ms:number,delta_ms:number,frame_index:number,index:number}
type Fit={simulation:boolean,source:{episode_index:number},pairs:Pair[],quality:{matched:number,max_abs_delta_ms:number,recorder_gap_count:number,pair_tolerance_ms:number},window:{kind:string,first_frame_index:number,last_frame_index:number,onset_ms:number,decision_ms:number,start_index:number,end_index:number},clock:{offset_ms:number,skew_ppm:number,max_residual_ms:number}}
type Anchor={kinetic_ms:number,recorder_ms:number}
const defaults=sync.anchors.map(a=>[a.kinetic_ms+'',a.recorder_ms+''])
export function Recorder({takes}:{takes:Take[]}){
 const [custom,mode]=useState(false),[id,choose]=useState(''),[csv,setCSV]=useState(''),[name,label]=useState(''),[ep,episode]=useState('7'),[rate,fps]=useState('40')
 const [rows,anchors]=useState(defaults),[consent,attest]=useState(false),[fault,drop]=useState(false)
 const [full,loaded]=useState<Take>()
 const [data,report]=useState<Fit>(),[error,problem]=useState(''),[pending,request]=useState(false),[idx,seek]=useState(0)
 const eligible=takes.filter(t=>t.origin==='camera'||t.origin==='video')
 const selected=custom?eligible.find(t=>t.id===id):example
 function clear(){loaded(undefined);problem('');report(undefined);seek(0)}
 function switchMode(useOwn:boolean){
  clear();mode(useOwn);attest(false);drop(false)
  anchors(useOwn?[['',''],['',''],['','']]:defaults);episode(useOwn?'':'7');fps(useOwn?'':'40')
 }
 async function run(){
  if(!selected)return
  clear();request(true)
  try{
   const text=custom?csv:fault?source.split('\n').filter(line=>!line.startsWith('244,')).join('\n'):source
   const clock:Anchor[]=rows.map(([a,b])=>({kinetic_ms:+a,recorder_ms:+b}))
   const evidence=custom?await readTake(selected.id):example
   const {alignment}=await post<{alignment:Fit}>('align',{csv:text,evidence:custom?await pack(evidence):file,episode:Number(ep),fps:Number(rate),simulation:!custom,consent:custom?consent:true,anchors:clock})
   loaded(evidence);report(alignment);seek(alignment.pairs.findIndex(p=>p.kinetic_ms===alignment.window.decision_ms))
  }catch(e){problem((e as Error).message)}finally{request(false)}
 }
 const rowsValid=ep!==''&&rate!==''&&+rate>0&&Number.isInteger(+ep)&&+ep>=0&&rows.every(row=>row.every(n=>n.trim()&&Number.isFinite(+n)))
 const pair=data?.pairs[idx]
 const span=data?.pairs.at(-1)?.kinetic_ms||1
 return <div className="recorder">
 <div className="panel setupRecorder"><div className="row"><div><small>EPISODE ALIGNMENT</small><h2>Find the exact robot frames</h2></div>
 <div className="switch"><button className={custom?'':'selected'} disabled={pending} onClick={()=>switchMode(false)}>Example</button><button className={custom?'selected':''} disabled={pending} onClick={()=>switchMode(true)}>My data</button></div></div>
 <p>{custom?'Select a recorded take and a CSV frame index for the same event. Use measured correspondences spanning the recording.':'Use the synthetic 40 Hz recorder log from episode 7. The two clocks run at different speeds. Three observed sync events let Kinetic estimate their offset and drift.'}</p>
 <fieldset disabled={pending} onChange={clear}>
 {custom&&<div className="recinput"><label>Recorded take<select value={id} onChange={e=>choose(e.target.value)}><option value="">Select camera or video take</option>{eligible.map(t=><option value={t.id} key={t.id}>{shortId(t)} · {t.command.task.object} to {t.command.task.bin}</option>)}</select></label>
 <label>Frame index<input type="file" accept=".csv" onChange={async e=>{const f=e.target.files?.[0];setCSV('');label('');if(!f)return;if(f.size>2000000){problem('Index exceeds 2 MB. Use the CLI.');return}
 const raw=await f.text();setCSV(raw);label(f.name)}}/></label>
 <p>Use this header in order <code>index,episode_index,frame_index,timestamp</code>. Timestamps are in seconds. For Parquet, use the included CLI.</p>
 {selected&&<p>Take range {selected.samples[0].t}–{selected.samples.at(-1)!.t} ms · {selected.samples.length} samples</p>}</div>}
 <div className="fitform"><div><small>RECORDER</small>
 <div className="fields"><label>Episode ID<input type="number" min="0" value={ep} readOnly={!custom} onChange={e=>episode(e.target.value)}/></label><label>Rate · Hz<input type="number" min="1" value={rate} readOnly={!custom} onChange={e=>fps(e.target.value)}/></label></div>
 <p className="tiny">{custom?name||'No index selected':'Synthetic index · 61 camera samples'}</p>
 </div><div><small>SYNC EVENTS · MILLISECONDS</small>
 <div className="anchors">{['Station','Recorder'].map((l,i)=><div key={l}><span>{l}</span>{rows.map((r,j)=><input key={j} aria-label={l+' sync '+(j+1)} value={r[i]} type="number" step="any" onChange={e=>anchors(rows.map((rr,k)=>k===j?rr.map((n,m)=>m===i?e.target.value:n):rr))}/>)}</div>)}</div></div></div>
 {custom?<label className="check"><input type="checkbox" checked={consent} onChange={e=>attest(e.target.checked)}/> I have permission to process these files locally and create a review sidecar. Temporary copies go to the local station server.</label>:<label className="check"><input type="checkbox" checked={fault} onChange={e=>drop(e.target.checked)}/> Simulate a dropped recorder frame inside the incident</label>}
 </fieldset>
 <div className="source"><button className="primary" disabled={!rowsValid||pending||!selected||(custom&&(!csv||!consent))} onClick={run}><Link2/>{pending?'Checking clocks…':'Align episode'}</button>
 {data&&<button className="secondary" onClick={()=>download('episode-'+data.source.episode_index+'.alignment.json',JSON.stringify(data,null,2))}><Download/> Download sidecar</button>}</div>
 {error&&<div className="reject" role="alert"><ShieldAlert/><div><strong>Alignment held</strong><p>{error}. No frame mapping was accepted.</p></div></div>}
 </div>
 {data&&pair&&selected&&full&&full.id===selected.id&&<div className="panel report">
 <div className="row"><h2>Episode {data.source.episode_index} · frames {data.window.first_frame_index}–{data.window.last_frame_index}</h2><span className="chip">{data.simulation?'Simulation':'Review only'} · {data.window.kind}</span></div>
 <div className="stats">{[['Paired frames',data.quality.matched+' / '+selected.samples.length],['Clock offset',+data.clock.offset_ms.toFixed(2)+' ms'],['Drift',data.clock.skew_ppm+' ppm'],['Max timing error',+data.quality.max_abs_delta_ms.toFixed(2)+' ms']].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
 <div className="syncview"><Evidence c={full} t={pair.kinetic_ms}/><div>
 <small>PAIRED OBSERVATION</small><h3>Sample {idx} → frame {pair.frame_index}</h3>
 <dl>{[['Camera time',pair.kinetic_ms+' ms'],['Recorder time',pair.recorder_ms+' ms'],['Original index',pair.index],['Nearest-frame error',+pair.delta_ms.toFixed(3)+' ms']].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
 <button className="secondary" onClick={()=>seek(data.pairs.findIndex(p=>p.kinetic_ms===data.window.onset_ms))}>Jump to incident <ArrowRight/></button>
 </div></div>
 <div className="row"><small>PAIR ERROR OVER TIME</small><span className="tiny">±{data.quality.pair_tolerance_ms} ms limit</span></div>
 <svg viewBox="0 0 920 90" aria-label="Pair timing errors" className="drift"><rect y="0" x={data.window.onset_ms/span*920} height={90} width={(data.window.decision_ms-data.window.onset_ms)/span*920} fill="#f9d3ad"/>
 <path d="M0 45 H920" stroke="#93aba2" strokeDasharray="4 3"/>
 <polyline points={data.pairs.map(p=>[920*p.kinetic_ms/span,45-40*p.delta_ms/data.quality.pair_tolerance_ms].join(',')).join(' ')} fill="none" stroke="#14705d" strokeWidth={2.5}/>
 <path d={'M'+(920*pair.kinetic_ms/span)+' 0 v90'} stroke="#122d2c" strokeWidth={3}/></svg>
 <input type="range" min={0} max={data.pairs.length-1} aria-label="Mapped sample" value={idx} onChange={e=>seek(+e.target.value)}/>
 <p>The shaded interval spans the first evidence and decision. Global rows {data.window.start_index}–{data.window.end_index} belong to the recorder. Pairing never changes training eligibility or writes robot controls.</p>
 </div>}
 </div>
}
