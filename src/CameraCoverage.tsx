import {useState} from 'react'
import {ArrowUpRight,Download} from 'lucide-react'
import {download} from './archive.ts'
import {cameraHistory,cameraReport,type Example} from './cameraHistory.ts'
import type {Dataset} from './desk.ts'
import type {Options,plan} from './training.ts'
import './cameraCoverage.css'

const num=(n:number)=>n.toLocaleString('en-US')
type Props={data:Dataset,options:Options,result:ReturnType<typeof plan>,withMedia:boolean,setHistory:(n:number)=>void,inspect:(example:Example)=>void}

export function CameraCoverage({data,options,result,withMedia,setHistory,inspect}:Props){
 const [notice,error]=useState('')
 const h=options.windows!.history
 const {train,validation}=cameraHistory(result,data.field!.pack.cameras,h)
 const total=train.stats.complete+validation.stats.complete
 const same=(train.stats.unchangedAll??0)+(validation.stats.unchangedAll??0)
 const summary=h===1?'Single frames':!total?'No full histories':num(same)+' of '+num(total)+' unchanged'
 async function save(){
  error('')
  try{download('camera-history.json',JSON.stringify(await cameraReport(data,options,withMedia),null,2)+'\n')}
  catch{error('Could not save the camera report. Check the selected split and try again.')}
 }
 function section(title:string,{stats,example}:typeof train){
  return <div className="cc-part">
   <div className="cc-head"><strong>{title}</strong><span>{num(stats.rows)} rows</span></div>
   {stats.rows>0&&<>
    {h>1&&stats.views.length>1&&<div className="cc-line"><span>All views unchanged</span><b>{num(stats.unchangedAll!)} / {num(stats.complete)}</b></div>}
    {stats.views.map(v=><div className="cc-view" key={v.view}>
     <div className="cc-line"><span>{v.view}</span><span>{num(v.repeated)} repeated frames</span></div>
     {v.unchanged!==null&&stats.complete>0&&<>
      <div className="cc-meter" aria-hidden="true"><i style={{width:100*v.unchanged/stats.complete+'%'}}/></div>
      <div className="cc-line"><span>Unchanged</span><b>{num(v.unchanged)} / {num(stats.complete)}</b></div>
     </>}
    </div>)}
    {example&&<button aria-label={'Inspect '+example.view+' · Ep '+example.episode+' · F'+example.first+'–'+example.frame}
     onClick={()=>inspect(example)}><span>Inspect {example.view} · Ep {example.episode}<span>F{example.first}–{example.frame}</span></span><ArrowUpRight/>
    </button>}
   </>}
  </div>
 }
 return <details className="split-windows cc-history">
  <summary>Camera history · {summary}</summary>
  <div className="cc-control"><label htmlFor="camera-history-size">Frames per history</label>
   <select id="camera-history-size" value={h} onChange={e=>setHistory(+e.target.value)}>
    {Array.from(new Set([1,2,4,8,h])).sort((a,b)=>a-b).map(n=><option value={n} key={n}>{n}</option>)}
   </select>
  </div>
  <p>This sets the camera and state history in the ZIP. {h>1?'The total counts histories where every view stayed identical for '+h+' frames. Padded histories are excluded.':'Select at least two frames to compare histories.'}</p>
  <div className="cc-grid">{section('Train',train)}{section('Validation',validation)}</div>
  <p>Each repeat matches the preceding source image in the episode, even across a trim. {(train.example||validation.example)&&'Inspect the longest retained run above. '}Actions stay eligible.</p>
  <p><b>camera_is_repeat</b> marks source repeats for each view. Ignore padded observations with <b>state_is_pad</b>. Verify the counts against your extracted ZIP with NumPy.</p>
  <button onClick={save}><Download/>Camera report JSON</button>
  <code>python3 read_training.py . --check-history camera-history.json{result.pending?' --allow-draft':''}</code>
  {notice&&<p role="alert">{notice}</p>}
 </details>
}
