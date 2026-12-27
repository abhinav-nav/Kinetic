import {lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react'
import type {FieldResult} from './field.ts'
import {createPortal} from 'react-dom'
import {ArrowRight,CameraOff,Check,Copy,Download,FolderOpen,X} from 'lucide-react'
import {cameraPlan,commands,inventory,type Snapshot,type View} from './snapshot.ts'
import converter from '../scripts/robotics/field.py?raw'
import {BatchPicker} from './BatchPicker.tsx'
import './snapshot.css'

const Prepare=import.meta.env.MODE==='web'?null:lazy(()=>import('./PrepareLocal.tsx'))
const canPrepare=!!Prepare&&document.documentElement.dataset.edition!=='review'&&
 location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname)
type Ready=(data:FieldResult)=>void

const count=(n:number)=>n.toLocaleString('en-US')
export function downloadConverter(){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([converter],{type:'text/plain'}))
 a.download='field.py'
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}

// Show only the first file in each view. Different v3 streams can have different cuts.
function RawView({view}:{view:View}){
 const [url,setUrl]=useState<string>()
 const [error,fail]=useState(false)
 useEffect(()=>{
  let live=true,src=''
  const f=view.first
  if(!f)return
  void f.slice(4,8).text().then(tag=>{
   if(!live)return
   if(tag!=='ftyp'){fail(true);return}
   src=URL.createObjectURL(f.slice(0,f.size,'video/mp4'))
   setUrl(src)
  }).catch(()=>{if(live)fail(true)})
  return ()=>{live=false;if(src)URL.revokeObjectURL(src)}
 },[view])
 return <div className="raw-media">{!view.first?<><CameraOff size={22}/>No MP4 files</>:error?'Preview unavailable':
  url?<video aria-label={view.role+' source preview'} src={url} preload="auto" muted playsInline controls onError={()=>fail(true)}/>:<>Opening…</>}</div>
}

export function Command({value,label}:{value:string,label:string}){
 const [notice,update]=useState('')
 return <div className="raw-command">
  <code>{value}</code>
  <button aria-label={'Copy '+label} onClick={async()=>{
   try{await navigator.clipboard.writeText(value);update('Copied')}
   catch{update('Select the text to copy')}
  }}>{notice==='Copied'?<Check/>:<Copy/>}<span role="status">{notice||'Copy'}</span></button>
 </div>
}

function Planner({files,source:original,open,ready}:{files:File[],source:Snapshot,open:()=>void,ready:Ready}){
 const [locked,lock]=useState(false)
 const [waiting,wait]=useState(false)
 const [picked,pick]=useState<Snapshot>()
 const source=picked??original
 const [chosen,select]=useState(()=>original.views.map(v=>v.role))
 const [local,chooseLocal]=useState(true)
 const [repo,id]=useState(''),[revision,commit]=useState(''),[license,terms]=useState('')
 const {issue,calibrated,clips,views}=useMemo(()=>cameraPlan(source,chosen),[source,chosen])
 const {input,inspect,prepare,catalog}=commands(source,chosen,repo,revision,license,local)
 const manual=<>
  <div className="raw-sub"><h3>Check locally</h3><button onClick={downloadConverter}><Download/>Download field.py</button></div>
  <p>Place the converter next to your snapshot. Run this from their parent folder with Python 3.12, PyArrow 20 and NumPy. {input.slice(2)!==source.folder&&<strong>Replace ./snapshot with the quoted folder path. </strong>}This reads the index and samples without encoding video.</p>
  {!chosen.length&&<p>With no views selected, inspection reports on all cameras.</p>}
  <Command key={inspect} value={inspect} label="inspection command"/>
  {!issue&&<details>
   <summary>Build conversion command <ArrowRight size={16}/></summary>
   <fieldset disabled={locked} className="raw-choices">
    <legend>Recording source</legend>
    <label><input type="radio" name="origin" checked={local} onChange={()=>chooseLocal(true)}/> Private recording</label>
    <label><input type="radio" name="origin" checked={!local} onChange={()=>chooseLocal(false)}/> Hugging Face</label>
   </fieldset>
   {local?<p>The converter fingerprints the index, samples and selected footage. No repository or account is needed. Keep any existing license and attribution with your data.</p>:<>
   <p>Enter the original dataset, commit and license. Kinetic includes this information with your export.</p>
   <div className="raw-fields">
    <label>Dataset ID<input autoComplete="off" spellCheck={false} placeholder="owner/dataset" value={repo} onChange={e=>id(e.target.value.trim())}/></label>
    <label>Commit revision<input autoComplete="off" spellCheck={false} placeholder="40 hexadecimal characters" value={revision} onChange={e=>commit(e.target.value.trim().toLowerCase())}/></label>
    <label>License ID<input autoComplete="off" spellCheck={false} placeholder="CC-BY-4.0" value={license} onChange={e=>terms(e.target.value.trim())}/></label>
   </div>
   </>}
   {prepare?<><Command key={prepare} value={prepare} label="conversion command"/>
    <p>Run after inspection passes with FFmpeg, libx264 and ffprobe. Use a new output folder. {input.slice(2)!==source.folder&&'Replace ./snapshot with the quoted folder path. '}The converter verifies the videos and writes the manifest and clips to ./prepared.</p></>:
    <p role="status">Use owner/dataset, a 40-character hexadecimal commit and a license ID without spaces.</p>}
  </details>}
 </>
 return <>
  <div className="raw-stats">{[
   [count(original.episodes),'Episodes'],[count(original.frames),'Rows'],[source.fps+' Hz','Sample rate'],
   [source.actions.length+' / '+source.states.length,'Action / state']
  ].map(([value,label])=><div key={label}><b>{value}</b><span>{label}</span></div>)}</div>
  <BatchPicker files={files} original={original} locked={locked} change={pick} wait={wait} local={canPrepare}
   manual={<><button onClick={downloadConverter}><Download/>Download field.py</button>
    <p>Place the converter beside your snapshot. Run this with Python 3.12, NumPy and PyArrow 20. Choose a new index filename each time. {input.slice(2)!==source.folder&&'Replace ./snapshot with the quoted folder path.'}</p>
    <Command value={catalog} label="index command"/></>}/>
  {!waiting&&<>
  <div className="raw-sub"><h3>Choose cameras</h3><span>LeRobot {source.format} · {source.tables} data {source.tables===1?'file':'files'}</span></div>
  <div className="raw-grid">
   {source.views.map(view=>{
    const selected=chosen.includes(view.role)
    return <div className="raw-card" key={view.role} data-selected={selected}>
     <RawView key={view.first?.webkitRelativePath} view={view}/>
     <label><input type="checkbox" disabled={locked} checked={selected} aria-label={'Include '+view.role} onChange={()=>
       select(selected?chosen.filter(r=>r!==view.role):[...chosen,view.role])}/>
      <b>{view.role}</b>
      <span data-missing={!view.files||!!view.missing}>
       {view.missing?view.missing+' missing':!view.files?'Missing':view.files+' MP4'+(view.files>1?'s':'')+' · '+(view.bytes/1048576).toFixed(1)+' MiB'}
      </span>
     </label>
    </div>
   })}
  </div>
  <p>First available file per view. Previews play independently. {source.format==='v3.0'?source.batch?'Shared files can start before the batch. Preparation reads all telemetry tables and trims the selected camera files to the exact episode spans.':'The offline check reads the Parquet index to find any missing camera segments.':'File counts follow the episode index. The offline check validates the sample rows and timestamps.'}</p>
  <div className="raw-result" data-invalid={!!issue} role="status">{issue||
   <><b>{count(clips)} planned {clips===1?'clip':'clips'}</b> · {calibrated?'Channels and cameras match a Sarvam profile. Check the task and framing after conversion.':'Motion review only. These channels, views or sample rate fall outside the calibrated label profiles.'}</>}</div>
  {canPrepare&&Prepare&&!issue&&local&&<Suspense fallback={<p role="status">Checking local preparation…</p>}>
   <Prepare key={chosen.join('.')+'-'+(source.batch?.ids.join(',')??'all')} files={files} source={source} views={views} lock={lock} ready={ready}/>
  </Suspense>}
  {!locked&&(canPrepare?<details className="prepare-cli">
   <summary>Command line &amp; dataset attribution <ArrowRight size={16}/></summary>
   {manual}
  </details>:manual)}
  </>}
  {!locked&&<div className="raw-foot"><span>Already converted?</span><button onClick={open}><FolderOpen/> Open prepared folder</button></div>}
 </>
}

export function SnapshotDialog({files,close,open,ready}:{files:File[],close:()=>void,open:()=>void,ready:Ready}){
 const dialog=useRef<HTMLDialogElement>(null)
 const [source,show]=useState<Snapshot>(),[error,fail]=useState('')
 useEffect(()=>{
  const node=dialog.current!
  node.showModal()
  let live=true
  void inventory(files).then(data=>{if(live)show(data)}).catch(e=>{
   if(live)fail(e instanceof SyntaxError||e instanceof TypeError?'Check the JSON in meta/info.json and the episode index.':e.message)
  })
  return ()=>{live=false;node.close()}
 },[files])
 return createPortal(<dialog className="raw-plan" ref={dialog} aria-labelledby="raw-title" onCancel={close}>
  <div className="raw-head">
   <div><div className="raw-caption">Snapshot inspection {source&&' / '+source.robot}</div>
    <h2 id="raw-title">{source?.folder??'LeRobot folder'}</h2></div>
   <button aria-label="Close snapshot inspection" onClick={close}><X/></button>
  </div>
  {source?<Planner files={files} source={source} ready={d=>{close();ready(d)}} open={()=>{close();open()}}/>:error?<p role="alert">{error}</p>:<p role="status">Reading the folder index…</p>}
 </dialog>,document.body)
}
