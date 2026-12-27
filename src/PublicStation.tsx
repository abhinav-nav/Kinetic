import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,CheckCircle2,Download,FileUp,FolderOpen,LockKeyhole} from 'lucide-react'
import {Brand} from './Brand.tsx'
import {LabelerHelp} from './LabelerHelp.tsx'
import {ProjectLibrary} from './ProjectLibrary.tsx'
import {Overview} from './Overview.tsx'
import {localLog,fromField,type Dataset} from './desk.ts'
import {importFolder} from './field.ts'
import {trajectoryLimits} from './trajectoryAudit.ts'
import TrajectoryAudit from './TrajectoryAudit.tsx'
import {SnapshotDialog,downloadConverter} from './SnapshotDialog.tsx'
import {hasSnapshot} from './snapshot.ts'
import './style.css'
import './station.css'
import './publicStation.css'

const privateStation=import.meta.env.MODE!=='web'&&document.documentElement.dataset.edition!=='review'
const notice=privateStation?'Local station · sharing is optional':'Private files stay in your browser'
function save(body:string,filename:string,type:string){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([body],{type}))
 a.download=filename
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}

function Intake({ready}:{ready:(d:Dataset)=>void}){
 const [snapshot,inspect]=useState<File[]>()
 const log=useRef<HTMLInputElement>(null),directory=useRef<HTMLInputElement>(null)
 const [message,set]=useState(''),[busy,loading]=useState(false),[drag,hover]=useState(false)
 const mounted=useRef(true)
 const help=useRef<HTMLDetailsElement>(null)
 useEffect(()=>{
  if(location.hash==='#labeler'&&help.current){help.current.open=true;help.current.scrollIntoView({block:'start'})}
 },[])
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])
 async function run(job:()=>Promise<Dataset|void>){
  if(busy)return
  set('');loading(true)
  try{
   const data=await job()
   if(data&&mounted.current)ready(data)
  }catch(e){
   if(mounted.current)set(e instanceof SyntaxError?'The selected data could not be read. Check the format and try again.':
    e instanceof TypeError?'Check the file encoding and format. Logs must be UTF-8.':e instanceof Error?e.message:'Choose another file and try again.')
  }finally{if(mounted.current)loading(false)}
 }
 function open(files:File[]){
  if(!files.length)return
  void run(async()=>{
   if(files.length===1&&/\.zip$/i.test(files[0].name))throw Error('For a project ZIP, open Projects and choose Restore backup. Extract prepared recordings before selecting the folder.')
   if(files.length!==1||!/\.(csv|jsonl|ndjson)$/i.test(files[0].name))throw Error('Select one CSV or JSONL action log. For video with motion data, use the prepared folder option below.')
   const f=files[0]
   if(!f.size)throw Error('This log is empty. Choose a file with recorded actions.')
   if(f.size>trajectoryLimits.maxBytes)throw Error('This file exceeds 8 MiB. Split the log between episodes and try again.')
   return localLog(f)
  })
 }
 function folder(files:File[]){
  if(!files.length)return
  void run(async()=>{
   if(hasSnapshot(files)){inspect(files);return}
   if(!window.isSecureContext)throw Error('Open this page over HTTPS to verify camera files.')
   if(!files.some(f=>/^field-[a-z0-9-]+\.json$/.test(f.name)))throw Error('Select the root with meta/info.json or a prepared Kinetic manifest. See “Prepare a LeRobot folder” below or select a CSV log instead.')
   return fromField(await importFolder(files))
  })
 }
 function pair(download:boolean){
  void run(async()=>{const {recoveryFolder}=await import('./recoveryFolder.ts');return recoveryFolder(download)})
 }
 function example(download:boolean){
  void run(async()=>{
   const response=await fetch('/assets/field-ur5.json')
   if(!response.ok)throw Error('The example is unavailable. You can still open your own data.')
   const {csv}=await response.json() as {csv:string}
   const lines=csv.split(/\r?\n/)
   const content=[lines[0],...lines.filter(line=>line.startsWith('16,'))].join('\n')+'\n'
   const filename='EvntCN-UR5-episode-16.csv'
   if(download){save(content,filename,'text/csv');return}
   return localLog(new File([content],filename,{type:'text/csv'}))
  })
 }
 return <section className="intake" aria-label="Open my data">
  {snapshot&&<SnapshotDialog files={snapshot} ready={d=>void run(async()=>fromField(d))} close={()=>inspect(undefined)} open={()=>directory.current?.click()}/>}
  <div className="intake-label">01 &nbsp; / &nbsp; Robot data{['yes','browser'].includes(document.documentElement.dataset.studio??'')&&<> &nbsp; · &nbsp; <a href="/train">Train a policy ↗</a></>}</div>
  <h1>Check your recordings</h1>
  <p>Find gaps, inspect motion and export review decisions. {privateStation?'You choose whether to share selected evidence for labelling.':'Your files stay on this device.'} Save a project here or export a review to keep your work.</p>
  <input type="file" ref={log} aria-label="Robot action log" hidden accept=".csv,.jsonl,.ndjson" onChange={e=>{open(Array.from(e.target.files??[]));e.target.value=''}}/>
  <input type="file" ref={directory} aria-label="Prepared LeRobot folder" hidden multiple {...{webkitdirectory:''}} onChange={e=>{folder(Array.from(e.target.files??[]));e.target.value=''}}/>
  <div className="intake-folder">
   <FolderOpen/><div><h2>Camera footage and actions</h2>
   <p>{privateStation?'Prepare a private LeRobot snapshot on this computer or open a prepared folder to review grip events and labels.':'Inspect cameras in a raw LeRobot snapshot or open a prepared folder to review grip events and labels.'}</p></div>
   <button disabled={busy} onClick={()=>directory.current?.click()}>Open LeRobot folder</button>
  </div>
  <div className="intake-example">
   <button disabled={busy} onClick={()=>pair(false)}>Open a real UR5 pair <ArrowRight/></button>
   <button disabled={busy} onClick={()=>pair(true)}><Download/> Download example folder</button>
  </div>
  {busy&&<p role="status">Checking the data…</p>}
  {message&&<p role="alert">{message}</p>}
  <div className="intake-drop" data-drag={drag} onDragOver={e=>{e.preventDefault();hover(true)}}
   onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))hover(false)}}
   onDrop={e=>{e.preventDefault();hover(false);open(Array.from(e.dataTransfer.files))}}>
   <FileUp/><h2>Drop an action log here</h2>
   <p>CSV or JSONL · Up to 8 MiB and 25,000 rows</p>
   <button className="intake-open" disabled={busy} onClick={()=>log.current?.click()}>Choose a file <ArrowRight/></button>
  </div>
  <div className="intake-example">
   <button disabled={busy} onClick={()=>example(false)}>Use a real UR5 log <ArrowRight/></button>
   <button disabled={busy} onClick={()=>example(true)}><Download/> Download example CSV</button>
  </div>
  <details>
   <summary>What should my file contain?</summary>
   <p>Use one row per sample in recording order. Include episode and frame numbers, time in seconds and action channels. State channels are optional.</p>
   <pre>{'episode_index,frame_index,timestamp,action.0,action.1\n0,0,0.000,0.20,0.05\n0,1,0.033,0.21,0.05'}</pre>
   <pre>{'{"episode_index":0,"frame_index":0,"timestamp":0,"action":[0.2,0.05]}'}</pre>
   <p>The example is a CSV adaptation of episode 16 from <a href="https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj" target="_blank" rel="noreferrer">EvntCN</a> under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.</p>
  </details>
  <details>
   <summary>How do I resume a review?</summary>
   <p>Choose Save project for automatic saves in this browser. Open Projects to return. To move between devices, choose Back up in Projects. Open Projects on the other device and select Restore backup. You can also export a review JSON and import it alongside the same original data and label file.</p>
  </details>
  <details>
   <summary>Prepare a LeRobot folder</summary>
   {privateStation&&<p>On macOS or Linux, open your snapshot, choose the cameras and select Prepare on this computer. The local station uses installed tools or an existing offline uv cache. Save up to 256 MiB per project. For published data, use the command line to retain attribution.</p>}
   <p>For a LeRobot v2.1 or v3.0 snapshot, run this converter locally with Python 3.12, PyArrow 20, NumPy, FFmpeg and ffprobe. For private recordings, select Private recording. For published data, supply the dataset ID, full 40-character revision and license. Choose the new folder above.</p>
   <button onClick={downloadConverter}><Download/> Download field.py</button>
   <p>Choose your raw folder above to preview cameras and build a command. Use a new output path outside the snapshot. The converter requires all views unless you select cameras explicitly, for example <code>--camera wrist</code>.</p>
   <pre>python3 field.py ./snapshot --inspect</pre>
   <pre>python3 field.py ./snapshot ./prepared --local</pre>
   <pre>python3 field.py ./snapshot ./prepared --repo OWNER/DATASET --revision FULL_COMMIT_SHA --slug arm --name "Arm recordings" --license LICENSE</pre>
  </details>
  <details ref={help} id="labeler">
   <summary>Generate labels with Sarvam</summary>
   <LabelerHelp/>
  </details>
 </section>
}

export default function PublicStation(){
 const query=new URLSearchParams(location.search)
 const library=query.get('station')==='projects'
 const [view,show]=useState<'desk'|'audit'|'import'>(()=>query.get('station')==='trajectories'?'audit':query.get('station')==='import'?'import':'desk')
 const cache=useRef<Dataset|undefined>(undefined)
 const reviewUrl=useRef('/?station')
 const [input,file]=useState<File>()
 const [opening,bump]=useState(0)
 const saved=useRef<Dataset['checks']|undefined>(undefined)
 function unsaved(){
  const data=cache.current
  if(data?.pendingLabels?.needsFile)return true
  if(data?.project)return data.checks!==data.project.saved&&data.checks!==saved.current
  return !!data&&data.tabSave!=='on'&&data.checks!==saved.current&&Object.values(data.checks).some(c=>c.decision||c.note?.trim())
 }
 useEffect(()=>{
  function before(e:BeforeUnloadEvent){
   if(unsaved()){e.preventDefault();e.returnValue=true}
  }
  window.addEventListener('beforeunload',before)
  return ()=>window.removeEventListener('beforeunload',before)
 },[])
 function switchTo(v:typeof view){
  if(view==='desk')reviewUrl.current='/'+location.search
  show(v);window.scrollTo(0,0)
  history.replaceState(null,'',v==='desk'?reviewUrl.current:'/?station='+(v==='audit'?'trajectories':'import'))
 }
 useEffect(()=>{document.title='Kinetic — '+(library?'Projects':view==='import'?'Open my data':view==='audit'?'Trajectory audit':'Review station')},[view])
 function ready(data:Dataset){
  if(unsaved()&&!window.confirm('Replace the current review? You will lose unsaved decisions or labels.'))return
  reviewUrl.current='/?station'
  cache.current=data;file(undefined);bump(n=>n+1);switchTo('desk')
 }
 return <div className="station web-station" data-view={view==='desk'?'Overview':'Intake'}>
  <header className="web-rail">
   <a href="/" aria-label="Kinetic home"><Brand/></a>
   <span><LockKeyhole/>{notice}</span>
   {!library&&<a className="kp-nav" href="/?station=projects">Projects</a>}
   {view!=='desk'&&<button onClick={()=>switchTo('desk')}><ArrowLeft/>{cache.current?'Back to review':'Review examples'}</button>}
   {!library&&view!=='import'&&<button onClick={()=>switchTo('import')}><FolderOpen/>Open my data</button>}
  </header>
  <main className="station-main">
   {view==='import'&&<Intake ready={ready}/>}
   {library&&<ProjectLibrary/>}
   {!library&&view==='desk'&&<Overview key={opening} cache={cache} onReviewSaved={data=>{saved.current=data.checks}} go={(f,kind)=>{
    if(kind==='Capture'){switchTo('import');return}
    file(f);switchTo('audit')
   }}/>}
   {view==='audit'&&<TrajectoryAudit initialFile={input} linked={cache.current?.field?cache.current:undefined}/>}
  </main>
  {!library&&view==='desk'&&<footer className="web-foot"><CheckCircle2/> Save a project in this browser or export a review for your records.</footer>}
 </div>
}
