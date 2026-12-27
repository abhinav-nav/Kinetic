import {createRoot} from 'react-dom/client'
import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,ArrowRight,ArrowLeft,Check,ChevronDown,ChevronRight,CirclePlay,CloudUpload,CodeXml,Copy,Download,FileCheck2,FolderOpen,KeyRound,LoaderCircle,LockKeyhole,Pause,Play,Plus,SlidersHorizontal,Trash2,X,BookOpen,Box} from 'lucide-react'
import '../../src/type/brand.css'
import {Brand} from '../../src/Brand'
import './app.css'
import {api,count,dates,done,pack,selectFiles,submit,type Report,type Run,type Session} from './client'
import {Results} from './Results'
import {header,infer,roles,standard,valid} from './columns'

const examples=[
 {id:'ur5',title:'UR5',task:'Two-object sort',episodes:53,frames:20613,ep:16,source:'EvntCN',repo:'EvntCN/ur5-pickplace-2obj'},
 {id:'so101',title:'SO-101',task:'Red cube placement',episodes:50,frames:19178,ep:7,source:'Z0217',repo:'Z0217/so101-pick-cube-dataset'},
 {id:'d1v1',title:'SO-101',task:'Blue cube placement',episodes:50,frames:21601,ep:1,source:'Luc Salommez',repo:'lsalomme/so101-d1v1-cube-pick-place'}
]
function Example({index,choose,use,busy}:{index:number,choose:(i:number)=>void,use:()=>void,busy:boolean}){
 const x=examples[index]
 const video=useRef<HTMLVideoElement>(null)
 const [playing,play]=useState(false)
 return <section className="example panel">
  <div className="film">
   <video ref={video} key={index} muted autoPlay={!matchMedia('(prefers-reduced-motion:reduce)').matches} loop playsInline preload="auto"
    aria-label={x.task+' demonstration'} src={'/assets/field-'+x.id+'-'+x.ep+'-0.mp4'} onPlay={()=>play(true)} onPause={()=>play(false)}/>
   <div className="stamp"><i/>{x.title} &nbsp; / &nbsp; EP {x.ep} &nbsp; / &nbsp; 30 HZ</div>
   <button className="video-btn" aria-label={playing?'Pause recording':'Play recording'} onClick={()=>playing?video.current?.pause():void video.current?.play()}>{playing?<Pause/>:<Play/>}</button>
  </div>
  <div className="exbody">
   <div className="row"><small>Real recordings</small><div className="dots">{examples.map((d,i)=><button key={d.id} aria-label={d.task} aria-pressed={i===index} onClick={()=>choose(i)}/>)}</div></div>
   <h3>{x.task}</h3>
   <p>{x.episodes} episodes · {count(x.frames)} frames · Saved Sarvam labels</p>
   <button className="secondary full" onClick={use} disabled={busy}><CirclePlay/>Train on {x.title} recordings<ArrowUpRight/></button>
   <div className="credit"><a href={'https://huggingface.co/datasets/'+x.repo} target="_blank" rel="noreferrer">{x.source}</a> · Adapted under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a></div>
  </div>
 </section>
}
function Create({session,open}:{session:Session,open:(id:string)=>void}){
 const [hf,tab]=useState(false),[repo,setRepo]=useState(''),[picked,pick]=useState<File[]>([]),[drag,over]=useState(false)
 const [save,keep]=useState(false),[names,headers]=useState<string[]>([]),[columns,columnsSet]=useState(''),[manual,assign]=useState(false)
 useEffect(()=>{
  let current=true
  const file=picked[0]
  if(file?.name.toLowerCase().endsWith('.csv')&&!file.webkitRelativePath){
   file.slice(0,65536).text().then(text=>{
    if(!current)return
    const keys=header(text)
    headers(keys);columnsSet(infer(keys));assign(keys.length>0&&!standard(keys))
   }).catch(()=>{})
  }
  return ()=>{current=false}
 },[picked])
 const [name,setName]=useState(''),[epochs,setEpochs]=useState(20),[live,consent]=useState(false)
 const [busy,status]=useState(''),[error,fail]=useState(''),[example,choose]=useState(0)
 const single=useRef<HTMLInputElement>(null),dir=useRef<HTMLInputElement>(null),controller=useRef<AbortController|null>(null)
 const folder=!!picked[0]?.webkitRelativePath
 const format=folder?'zip':picked[0]?.name.split('.').at(-1)?.toLowerCase()
 const sending=folder&&!live?picked.filter(f=>!f.name.toLowerCase().endsWith('.mp4')):picked
 const size=sending.reduce((s,f)=>s+f.size,0)
 const label=folder?picked[0].webkitRelativePath.split('/')[0]:picked[0]?.name
 function chooseFiles(files:File[],directory=false){
  fail('');consent(false);keep(false);assign(false);headers([]);pick([])
  if(!directory&&(files.length!==1||!/\.(csv|jsonl|parquet|zip)$/i.test(files[0].name)))return fail('Select one CSV, JSONL, Parquet or ZIP, or use Choose folder for LeRobot.')
  const allowed=directory?selectFiles(files):files
  if(!allowed.length||allowed.every(f=>!f.size||f.name.toLowerCase().endsWith('.mp4')))return fail('No recordings found. Choose the folder containing meta and data, or a prepared Kinetic folder.')
  if(allowed.length>16384||allowed.reduce((n,f)=>n+(directory&&f.name.toLowerCase().endsWith('.mp4')?0:f.size),0)>session.maxUpload)return fail('Choose up to 1 GiB and 16,384 files. Keep each recording in one piece.')
  pick(allowed)
 }
 async function start(source?:string){
  if(controller.current)return
  fail('');status('Preparing…')
  const scope=new AbortController()
  controller.current=scope
  try{
   const params=new URLSearchParams({epochs:String(epochs)})
   let file:Blob|undefined
   if(source)params.set('source',source)
   else{
    if(hf){
     const id=repo.trim().replace(/^https:\/\/huggingface.co\/datasets\//,'').replace(/\/$/,'')
     if(!id.includes('/'))throw Error('Enter the dataset page link or owner/dataset.')
     params.set('source','hf:'+id)
    }else{
     if(!picked.length)throw Error('Select a dataset first.')
     params.set('format',format!)
     if(save)params.set('save','true')
     if(manual&&format==='csv'){
      if(!valid(columns))throw Error('Choose an episode column, at least one state and one action. Use each metadata field only once.')
      params.set('columns',columns)
     }
     if(live&&format==='zip'){
      if(size>session.maxUpload)throw Error('Choose a smaller camera batch for managed labelling. The upload limit is 1 GiB.')
      params.set('live','true');params.set('consent','true')
     }
     file=folder?await pack(sending,scope.signal,n=>status('Packing '+n+' of '+sending.length)):picked[0]
    }
    if(name.trim())params.set('name',name.trim())
   }
   const run=await submit(params,file,scope.signal,status)
   open(run.id)
  }catch(e){if(!scope.signal.aborted)fail((e as Error).message)}
  finally{controller.current=null;status('')}
 }
 return <>
  <div className="title"><div><h1>Train a policy</h1><p>Learn from recorded states and actions. Compare two policies on the same held-out recordings.</p></div></div>
  <div className="create">
   <section className="panel import">
    <div className="tabs"><button aria-pressed={!hf} onClick={()=>{tab(false);fail('')}} disabled={!!busy}><CloudUpload/>Upload data</button>
     <button aria-pressed={hf} onClick={()=>{tab(true);fail('')}} disabled={!!busy}><Box/>Hugging Face</button></div>
    <input hidden ref={single} type="file" aria-label="Dataset file" accept=".csv,.jsonl,.parquet,.zip" onChange={e=>{chooseFiles(Array.from(e.target.files||[]));e.target.value=''}}/>
    <input hidden ref={dir} type="file" aria-label="LeRobot folder" multiple {...{webkitdirectory:''}} onChange={e=>{chooseFiles(Array.from(e.target.files||[]),true);e.target.value=''}}/>
    {hf?<div className="repo"><label htmlFor="repo">Public LeRobot dataset</label>
     <input id="repo" value={repo} onChange={e=>setRepo(e.target.value)} placeholder="owner/dataset or Hugging Face URL"/>
     <p>Kinetic fetches numeric observations and actions at a pinned revision. Cameras stay on the Hub.</p>
     <button className="link" onClick={()=>setRepo('Z0217/so101-pick-cube-dataset')}>Use a public SO-101 dataset <ArrowUpRight/></button></div>:
    <div className="drop" data-drag={drag} onDragOver={e=>{e.preventDefault();over(true)}} onDragLeave={()=>over(false)}
     onDrop={e=>{e.preventDefault();over(false);if(!busy)chooseFiles(Array.from(e.dataTransfer.files))}}>
     {picked.length?<><FileCheck2/><h3>{label}</h3><p>{sending.length} file{sending.length!==1?'s':''} · {(size/1048576).toFixed(2)} MiB{folder&&!live?' · Video excluded':''}</p>
      <button className="link" disabled={!!busy} onClick={()=>{pick([]);consent(false);keep(false);assign(false);fail('')}}>Remove selection</button>
      {folder&&<details><summary>View selected files</summary><div className="filenames">{sending.map(f=><div key={f.webkitRelativePath}>{f.webkitRelativePath}</div>)}</div></details>}</>:
     <><CloudUpload/><h3>Drop your demonstrations here</h3>
     <p>CSV, JSONL, Parquet or ZIP · Up to 1 GiB</p>
     <div className="select"><button className="secondary" disabled={!!busy} onClick={()=>single.current?.click()}>Choose file</button>
     <button className="link" disabled={!!busy} onClick={()=>dir.current?.click()}><FolderOpen/>Choose folder</button></div></>}
    </div>}
    {!hf&&format==='csv'&&names.length>0&&<div className="map">
     <label><input type="checkbox" checked={manual} onChange={e=>assign(e.target.checked)}/> Choose CSV columns</label>
     {manual&&<><p>Check each suggestion. States are what the robot observes. Actions are what you want it to predict. Select the episode ID to separate recordings.</p>
      <div className="scroll">{names.map((n,i)=><label key={i} className="row"><span>{n}</span>
       <select aria-label={'Role for '+n} value={columns[i]} onChange={e=>columnsSet(columns.slice(0,i)+e.target.value+columns.slice(i+1))}>
       {Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>)}</div>
       <p>One numeric channel per selected column. Episode IDs are numbered in order of appearance and listed in the metrics file.</p></>}
    </div>}
    {!hf&&picked.length>0&&<label className="save"><input type="checkbox" checked={save} onChange={e=>keep(e.target.checked)}/> Save this dataset on the server for 7 days to retrain</label>}
    <details className="format"><summary>What should my data look like?<ChevronDown/></summary>
     <p>Use at least two independent recordings. Each step needs a numeric state and a demonstrated action. Use a LeRobot v2.1 or v3.0 folder, a Kinetic split ZIP or a table with consecutive frame numbers per episode.</p>
     <code>episode_index,frame_index,state_0,state_1,action_0</code>
     <p>Include a <code>group</code> column if multiple episodes share one recording. Maximum 500,000 rows. Video alone cannot supply action targets.</p>
     <a href="/studio-assets/ur5-example.csv" download>Download a real CSV</a> · <a href="https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj">EvntCN</a> · CC BY 4.0</details>
    {!hf&&format==='zip'&&<div className="notice">
     {session.managed?<label className={'live-opt'+(live?' checked':'')}><input type="checkbox" checked={live} onChange={e=>consent(e.target.checked)}/><span><b>Use live Sarvam labels</b><span>I authorize sharing selected camera crops, tasks and observations with Sarvam. The host pays for these requests.</span></span></label>:<>Motion training is available. This host has disabled new Sarvam requests.</>}
    </div>}
    <details className="settings"><summary><SlidersHorizontal/>Training settings <span>{epochs} epochs</span><ChevronDown/></summary>
     <div className="fields"><label>Run name<input maxLength={80} placeholder="My demonstrations" value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Epochs<select value={epochs} onChange={e=>setEpochs(+e.target.value)}>{[5,10,20,40,60].map(n=><option key={n}>{n}</option>)}</select></label></div>
     <p>Two behavior cloning models learn from the previous and current robot states. Both use the same recording split. Inputs exclude images and language.</p>
    </details>
    <div className="bottom">
     {error&&<p className="error" role="alert">{error}</p>}
     <div className="row"><button className="primary full" onClick={()=>void start()} disabled={!!busy||(!hf&&!picked.length)||(hf&&!repo.trim())}>{busy?<><LoaderCircle className="spin"/>{busy}</>:<>Train policy <ArrowRight/></>}</button>
      {busy&&<button className="small-btn" onClick={()=>controller.current?.abort()}>Cancel</button>}</div>
     <p className="privacy"><LockKeyhole/><span>Training sends selected data to this server. {save&&!hf&&picked.length?'The upload stays with the completed run for 7 days.':'Inputs are removed after the run.'} Results include samples and expire after 7 days. <a href="/offline" download>Train offline instead</a></span></p>
    </div>
   </section>
   <Example index={example} choose={choose} busy={!!busy} use={()=>void start('example:'+examples[example].id)}/>
  </div>
 </>
}
function Modal({title,close,children}:{title:string,close:()=>void,children:React.ReactNode}){
 const dialog=useRef<HTMLDialogElement>(null)
 useEffect(()=>{const d=dialog.current!;d.showModal();return()=>d.close()},[])
 return <dialog ref={dialog} aria-label={title} onCancel={close}><div className="row"><h2>{title}</h2><button className="icon" aria-label="Close" onClick={close}><X/></button></div>{children}</dialog>
}
function Access({session,close,reset}:{session:Session,close:()=>void,reset:()=>void}){
 const [key,show]=useState(''),[entry,type]=useState(''),[error,fail]=useState(''),[copied,copy]=useState(false)
 async function run(fn:()=>Promise<unknown>){fail('');try{await fn()}catch(e){fail((e as Error).message)}}
 return <Modal title="Workspace access" close={close}>
  <p>Workspace <b>{session.workspace}</b> · Runs expire after 7 days. The access key gives full control of this workspace, including downloads and deletion. Keep it private.</p>
  {key?<><input className="mono" aria-label="Your private key" value={key} readOnly onFocus={e=>e.target.select()}/>
   <button className="secondary" onClick={()=>run(async()=>{await navigator.clipboard.writeText(key);copy(true)})}>{copied?<Check/>:<Copy/>}{copied?'Copied':'Copy key'}</button></>:
   <button className="secondary" onClick={()=>run(async()=>show((await api<{key:string}>('/key','POST')).key))}><KeyRound/>Reveal workspace key</button>}
  <hr/><h3>Open another workspace</h3>
  <p>Save your current key before switching. You’ll need it to get back.</p>
  <input type="password" autoComplete="off" aria-label="Workspace key" value={entry} placeholder="Paste private key" onChange={e=>type(e.target.value)}/>
  <div className="row"><button className="primary" disabled={!entry.trim()} onClick={()=>run(async()=>{await api('/session','POST',entry.trim());reset()})}>Open workspace</button>
  <button className="link" onClick={()=>run(async()=>{if(confirm('Start a new workspace? Save your current key first to keep access.')){await api('/logout','POST');reset()}})}>Sign out</button></div>
  {error&&<p role="alert" className="error">{error}</p>}
 </Modal>
}
function Docs({close,run}:{close:()=>void,run?:Run}){
 const wheel='kinetic_policy_client-1.0.0-py3-none-any.whl'
 const snippet='from kinetic_client import Client\n\nclient = Client('+JSON.stringify(location.origin)+')\n'+(run?.status==='ready'?'run = client.run("'+run.id+'")':'run = client.train("example:ur5")')+'\nmetrics = run.metrics()\nrun.download("policy.zip")\nactions = run.predict(metrics["preview"]["states"][:5])'
 return <Modal title="API & Python" close={close}>
  <p>Download the Python 3.10+ client. To open existing runs, set the environment variable <code>KINETIC_KEY</code> to your private workspace key. Without it you get a new workspace.</p>
  <a className="secondary" download href={'/studio-assets/'+wheel}><Download/>Download Python client</a>
  <pre>python -m pip install {wheel}</pre>
  <pre>{snippet}</pre>
  <p>Change the example to a local file, a LeRobot folder or <code>hf:owner/repo</code>. The prediction endpoint returns numbers for offline evaluation.</p>
  <a className="link" href="/openapi.json" target="_blank" rel="noreferrer">HTTP API schema <ArrowUpRight/></a>
 </Modal>
}
function History({runs,open,remove}:{runs:Run[],open:(id:string)=>void,remove:(r:Run)=>void}){
 return <section className="history">
 <div className="row"><h2>Training runs <span>{runs.length}</span></h2><small>7 day retention</small></div>
 {!runs.length?<div className="nothing">Your checkpoints and comparisons will appear here.</div>:runs.map(r=>
 <div className="runrow" key={r.id}>
  <button className="run" onClick={()=>open(r.id)}>
   <span><b>{r.name}</b><small>{r.saved&&r.status==='ready'?'Saved dataset':r.source==='upload'?'Uploaded data':r.source.startsWith('hf:')?'Hugging Face':'Reference dataset'} · {r.epochs} epochs</small></span>
   <span className="date">{dates(r.created)}</span>
   <span className={'badge '+r.status}><i/>{r.status}</span><ChevronRight/>
  </button>
  <button className="icon" disabled={!done(r)} aria-label={'Delete '+r.name} onClick={()=>remove(r)}><Trash2/></button>
 </div>)}</section>
}
function App(){
 const [session,connect]=useState<Session>(),[runs,store]=useState<Run[]>([]),[report,publish]=useState<{id:string,data:Report}>()
 const [id,select]=useState(new URLSearchParams(location.search).get('run')||''),[error,fail]=useState(''),[modal,dialog]=useState('')
 const run=runs.find(r=>r.id===id)
 function open(next:string){
  history.pushState({},'',next?'/train?run='+next:'/train')
  select(next);fail('');window.scrollTo({top:0})
 }
 useEffect(()=>{
  const back=()=>select(new URLSearchParams(location.search).get('run')||'')
  window.addEventListener('popstate',back)
  return ()=>window.removeEventListener('popstate',back)
 },[])
 useEffect(()=>{
  let live=true,timer=0
  async function reload(){
   let pause=4500
   try{
    const s=session||await api<Session>('/session','POST')
    if(!live)return
    if(!session){connect(s);if(s.managed)document.title='Policy Studio · Kinetic + Sarvam'}
    const {runs}=await api<{runs:Run[]}>('/runs')
    if(!live)return
    store(runs)
    const active=runs.find(r=>r.id===id)
    if(active?.status==='ready'&&report?.id!==id){
     const data=await api<Report>('/runs/'+id+'/metrics')
     if(!live)return
     publish({id,data})
    }
    if(runs.some(r=>!done(r)))pause=550
    fail(id&&!active?'This run has expired or belongs to another workspace.':'')
   }catch(e){if(live)fail((e as Error).message)}
   if(live)timer=window.setTimeout(reload,pause)
  }
  void reload()
  return ()=>{live=false;clearTimeout(timer)}
 },[id,session,report?.id])
 async function remove(r:Run){
  if(!confirm('Delete '+r.name+' and its checkpoints? This cannot be undone.'))return
  try{await api('/runs/'+r.id,'DELETE');store(runs.filter(a=>a.id!==r.id));if(r.id===id)open('')}
  catch(e){fail((e as Error).message)}
 }
 return <>
  <header><div className="wrap bar">
   <a href="/" className="brand" aria-label="Kinetic home"><Brand/></a><a href="/train" className="word">Policy Studio</a>
   <nav><a href="/?station=import"><BookOpen/>Review data</a>
    <button aria-label="API and Python" onClick={()=>dialog('docs')}><CodeXml/><span>API & Python</span></button>
    <button aria-label="Workspace access" className="key" disabled={!session} onClick={()=>dialog('access')}><KeyRound/><span>Workspace</span></button></nav>
  </div></header>
  <main className="wrap">
   {id&&<button className="back link" onClick={()=>open('')}><ArrowLeft/>All runs</button>}
   {error&&<p className="error" role="alert">{error}</p>}
   {!session||id&&!run&&!error?<p role="status" className="loading">Opening workspace…</p>:run?
    <><div className="title"><div><h1>{run.name}</h1><p>{dates(run.created)} · {run.epochs} epochs · {run.id.slice(0,10)}</p></div>
      <button className="secondary" onClick={()=>open('')}><Plus/>New run</button></div>
     {run.status==='ready'&&report?.id===run.id?<Results key={id} report={report.data} run={run} open={open}/>:
      <section className="panel wait" role="status">
       {!done(run)&&<LoaderCircle className="spin"/>}<small>{run.live ? 'Live Sarvam · ' : ''}{run.status}</small><h2>{run.message}</h2>
       {!done(run)?<><progress max="100" value={run.progress}/><p>You can close this tab. Reopen the workspace to see the results.</p>
       <button className="secondary" disabled={run.status==='stopping'||run.status==='receiving'} onClick={()=>api('/runs/'+id+'/cancel','POST').catch(e=>fail(e.message))}>Stop run</button></>:
        run.status!=='ready'&&<button className="primary" onClick={()=>open('')}>Choose another dataset</button>}
      </section>}</>:<Create session={session} open={open}/>}
   {session&&<History runs={runs} open={open} remove={remove}/>}
   <footer><a className="link" download href="/offline"><Download/>Offline trainer</a><a className="link" href="/?station=import">Review demonstrations <ArrowRight/></a></footer>
  </main>
  {modal==='docs'&&<Docs close={()=>dialog('')} run={run}/>}
  {modal==='access'&&session&&<Access session={session} close={()=>dialog('')} reset={()=>location.assign('/train')}/>}
 </>
}
createRoot(document.getElementById('root')!).render(<App/>)
