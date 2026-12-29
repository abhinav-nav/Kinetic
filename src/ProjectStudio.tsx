import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowRight,AudioLines,Blocks,Box,ChevronRight,Copy,Database,Download,FolderOpen,History,KeyRound,PanelTop,Play,Plus,Save,Settings2,Trash2,Upload,X} from 'lucide-react'
import {trainEpisodes} from './operatorRules.ts'
import {Brand} from './Brand.tsx'
import {useTrialStatus} from './useTrial.ts'
import {StudioConnections,enabled,initial,remainingText,type Connection} from './StudioConnections.tsx'
import {RobotSetup,StudioData} from './StudioData.tsx'
import {archiveMembers} from './robotArchive.ts'
import {readBackup,restoreBackup,type OriginalBackup,type Active} from './studioBackup.ts'
import {StudioFit,score} from './StudioFit.tsx'
import {StudioReview} from './StudioReview.tsx'
import {attach,loadExample} from './projectImport.ts'
import {linkedEvidence} from './projectEvidence.ts'
import {library,ProjectConflict,ProjectStorageError,runFit,type Run,type Saved} from './studioRuns.ts'
import {fresh,preset,parseProject,openBundle,serialize,saveAs,validateFit,sameProfile,sameRunSettings,type Project,type Profile,type Reference} from './studioProject.ts'
import './type/brand.css'
import './studio-ui.css'

const pages=['Projects','Data','Robot & task','Review','Train & compare','History','Connections'] as const
type Page=typeof pages[number]
const icons=[Blocks,Database,Settings2,PanelTop,Play,History,KeyRound]
const empty=(p:Project=fresh()):Active=>({p,files:new Map(),originals:[]})
const repo='https://github.com/abhinav-nav/Kinetic/blob/main/studio/PROJECTS.md'
const examples=[
 {type:'ur5',id:14,name:'The returning cylinder',desc:'An earlier grip changes the label.',cam:1},
 {type:'ur5',id:20,name:'The disputed pick',desc:'Movement alone can mislead.',cam:0},
 {type:'so101',id:0,name:'The first grasp',desc:'Trace the cube into the clear box.',cam:0}
] as const
function message(e:unknown){
 if(e instanceof Error&&e.name==='ZodError')return 'Check the project name, profile, split, training limits and decisions. Unexpected fields are blocked.'
 if(e instanceof SyntaxError)return 'Cannot read this file. Check its format and version.'
 return e instanceof Error?e.message.slice(0,400):'Unable to complete this step.'
}
const stamp=(time:number)=>new Date(time).toLocaleString()
const saveFailed='Browser storage is full or unavailable. Keep this tab open and download a backup before leaving.'
// The narrow layout scrolls the step navigation independently of the document.
function revealStep(button:HTMLElement|null){
 const rail=button?.closest<HTMLElement>('.sidebar')
 if(!button||!rail||rail.scrollWidth<=rail.clientWidth)return
 const item=button.getBoundingClientRect(),view=rail.getBoundingClientRect()
 if(item.left<view.left+8||item.right>view.right-8)rail.scrollLeft+=item.left-view.left+(item.width-view.width)/2
}
export default function ProjectStudio(){
 const {trial,checking}=useTrialStatus()
 const [page,show]=useState<Page>('Projects'),[last,prior]=useState<Page>('Projects')
 const step=useRef<HTMLButtonElement>(null)
 useLayoutEffect(()=>{
  const button=step.current,rail=button?.closest<HTMLElement>('.sidebar')
  if(!button||!rail)return
  revealStep(button)
  const observer=new ResizeObserver(()=>revealStep(button))
  observer.observe(rail)
  observer.observe(button)
  return ()=>observer.disconnect()
 },[page])
 const [current,setActive]=useState<Active>(empty),[key,identify]=useState('')
 const [openedAt,revision]=useState<number>(),[saveCopy,conflicted]=useState(false)
 const [saved,store]=useState<Saved[]>([]),[versions,history]=useState<Project[]>([]),[runs,results]=useState<Run[]>([])
 const [which,choose]=useState(''),[episode,select]=useState(0),[connection,configure]=useState<Connection>(initial)
 const [pending,wait]=useState(''),[cancel,stop]=useState<()=>void>(),[progress,tell]=useState('')
 const [error,warn]=useState(''),[notice,say]=useState(''),[modified,changed]=useState(false),[attempt,refresh]=useState(0)
 const [draft,stage]=useState<Profile>()
 const [reviewDraft,markReviewDraft]=useState(false)
 const dirty=modified||!!draft||reviewDraft
 const once=useRef(false),guarded=useRef(false),picker=useRef<HTMLInputElement>(null)
 const {p,d,t}=current,active=enabled(connection,trial)
 const latestRun=runs.find(r=>r.project.snapshot===p.snapshot)
 const currentRun=runs.find(r=>r.id===which)??latestRun
 const prev=currentRun&&runs[runs.indexOf(currentRun)+1]
 const tabKey=key+':'+p.snapshot+':'+attempt
 function editProfile(profile:Profile){
  stage(sameProfile(profile,p.profile)?undefined:profile)
  warn('');say('')
 }
 function applyProfile(){
  if(!draft)return p
  if(!draft.robot.trim()){
   warn('Enter a robot name or discard your profile edits.');window.scrollTo(0,0);return
  }
  if(p.decisions.length&&!window.confirm('Apply this profile and clear '+p.decisions.length+' review decisions? Saved runs will keep their original settings.'))return
  const next={...p,profile:draft,decisions:[]}
  update(next);stage(undefined)
  return next
 }
 function leaveEpisode(){
  if(!reviewDraft)return true
  if(!window.confirm('Discard this unapplied review? Cancel to stay and apply your decision.'))return false
  markReviewDraft(false)
  return true
 }
 function pickEpisode(id:number){
  if(id===episode||!leaveEpisode())return false
  select(id)
  return true
 }
 function discardReview(){
  markReviewDraft(false);refresh(n=>n+1)
 }
 function go(next:Page){
  if(page==='Review'&&next!==page&&!leaveEpisode())return
  if(page==='Robot & task'&&next!==page&&!applyProfile())return
  warn('');say('');show(next);window.scrollTo(0,0)
  if(next==='Connections'&&page!==next)prior(page)
 }
 function edit(a:Active){
  if(connection.mode==='Shared trial'&&a.p.assets!==p.assets)configure(initial)
  // Reconnecting the original files only changes the in-memory data handles.
  if(a.p!==p)changed(true)
  setActive(a);say('');warn('')
 }
 function update(project:Project){edit({...current,p:project})}
 function config(project=p){return serialize(project,[connection.general,connection.voice.token])}
 async function guard(label:string,fn:()=>Promise<void>){
  if(guarded.current||cancel)return
  guarded.current=true;wait(label);warn('');say('')
  try{await fn()}catch(e){
   if(e instanceof ProjectConflict)store(e.entries)
   warn(message(e));window.scrollTo(0,0)
  }finally{wait('');guarded.current=false}
 }
 function safe(fn:()=>void){try{fn()}catch(e){warn(message(e));window.scrollTo(0,0)}}
 function clearForNew(){
  return !dirty||window.confirm('Leave this unsaved workspace? Download or save the current project first if you need it.')
 }
 function replace(next?:Active,start:Page='Data',entry?:Saved,id?:number){
  const a=next??empty()
  revision(entry?.time);conflicted(false)
  setActive(a);identify(entry?.id??crypto.randomUUID());results(entry?.runs??[]);history(entry?.versions??[])
  choose(entry?.runs.find(r=>sameRunSettings(r.project,a.p))?.id??'')
  select(id??a.p.split.train[0]??a.p.split.validation[0]??0)
  configure(initial);changed(!!next&&!entry);go(start);refresh(n=>n+1)
 }
 function create(){if(clearForNew())replace()}
 async function example(type:Reference,id:number){
  const table=await loadExample(type)
  const base=fresh()
  base.profile=preset(type);base.name=examples.find(e=>e.type===type&&e.id===id)?.name??'UR5 · Episode '+id
  const {data,project}=await attach(base,table,table.mapping,table.fps)
  if(type==='ur5'){
   project.decisions=trainEpisodes.filter(e=>e.hold).map(e=>({id:e.id,action:'hold',instruction:e.instruction||e.hold,
    operator:e.hold,language:'en-IN',excerpt:'',reason:e.hold,evidence:'Recorded UR5 audit · initial hold'}))
  }
  replace({...empty(project),d:data,t:table},'Review',undefined,id)
  configure({...initial,mode:'Shared trial',consent:true})
 }
 function connectExample(){
  void guard('Checking reference fingerprint',async()=>{
   if(p.source.kind!=='ur5'&&p.source.kind!=='so101')throw Error('Choose the correct reference dataset.')
   const table=await loadExample(p.source.kind)
   const {data}=await attach(p,table,p.mapping,p.profile.fps,true)
   setActive({...current,d:data,t:table});go('Review')
  })
 }
 async function imported(file:File,backup?:OriginalBackup){
  if(file&&/\.zip$/i.test(file.name)){
   const bundle=backup??await readBackup(await archiveMembers(file))
   if(!bundle)throw Error('Choose a Kinetic backup or comparison ZIP. For a dataset ZIP, use Upload dataset.')
   config(bundle.project)
   const restored=await restoreBackup(bundle)
   if(clearForNew()){
    replace(restored,'Data',undefined,bundle.comparison?.id)
    if(bundle.comparison)say('Opened the what-if project for episode '+bundle.comparison.id+'. Choose Train & compare to refit. The original policies stay in the ZIP.')
   }
   return
  }
  if(!file||file.size>64*1024**2)throw Error('Choose a project export of up to 64 MiB.')
  const text=await file.text()
  const {project,data}=/\.kproject$/i.test(file.name)?await openBundle(text):{project:parseProject(text),data:undefined}
  config(project)
  if(clearForNew())replace({...empty(project),d:data},'Data')
 }
 useEffect(()=>{
  if(once.current)return
  once.current=true
  void library().then(store).catch(()=>warn('Browser storage unavailable. Download your project to keep changes.'))
  const params=new URLSearchParams(location.search)
  if(params.get('new')==='1'){create();return}
  const id=params.get('example')
  if(id!==null&&(id==='14'||id==='0'||trainEpisodes.some(e=>e.hold&&String(e.id)===id)))void guard('Loading recorded demonstrations',()=>example(id==='0'?'so101':'ur5',+id))
 },[])
 useEffect(()=>{
  if(!dirty)return
  const handler=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
  window.addEventListener('beforeunload',handler)
  return ()=>window.removeEventListener('beforeunload',handler)
 },[dirty])
 function version(a:Active){
  if(connection.mode!=='Local only')configure({...connection,mode:'Local only',consent:false})
  if(p.snapshot)history([p,...versions])
  edit(a);select(a.p.split.train[0]??a.p.split.validation[0]??0);choose('');refresh(n=>n+1)
  window.scrollTo(0,0);say('Dataset version ready. Check the robot profile and review evidence before training.')
 }
 function restoreRun(run:Run){
  const project={...run.project,name:p.name}
  const same=p.snapshot===project.snapshot
  const files=same?linkedEvidence(project.assets,current.files):new Map()
  const unlink=files.size<current.files.size
  const message='Restore this run’s settings, decisions and evidence list?'+(unlink?' Files outside this selection will be disconnected. Your originals stay on your device.':'')
  if(!window.confirm(message))return
  if(same)edit({...current,p:project,files})
  else version(empty(project))
  choose(run.id)
  go('Data')
 }
 function review(id?:number){if(id!==undefined)select(id);go('Review')}
 function save(){
  void guard('Saving in this browser',async()=>{
   const ready=applyProfile()
   if(!ready)return
   const project=parseProject(config(ready))
   if(saveCopy)project.name=project.name.slice(0,85)+' copy'
   const entry={id:saveCopy?crypto.randomUUID():key,time:Date.now(),project,runs,versions}
   for(const v of [...versions,...runs.map(r=>r.project)])config(v)
   try{
    const entries=await library(entry,saveCopy?undefined:openedAt)
    store(entries);revision(entries.find(item=>item.id===entry.id)!.time)
   }catch(e){
    if(e instanceof ProjectConflict)conflicted(true)
    if(e instanceof ProjectStorageError){warn(saveFailed);window.scrollTo(0,0);return}
    throw e
   }
   if(saveCopy){identify(entry.id);setActive({...current,p:project});conflicted(false)}
   changed(false);say('Saved on this browser. Reconnect original files when reopening.')
   // A refresh should offer the saved project, not repeat the landing page's launch action.
   const url=new URL(location.href)
   if(url.searchParams.get('new')==='1'||url.searchParams.has('example')){
    url.searchParams.delete('new');url.searchParams.delete('example')
    try{window.history.replaceState(window.history.state,'',url)}
    catch{say('Saved on this browser. Choose Projects to reopen it.')}
   }
  })
 }
 function bundle(){
  if(!d||!d.states.length)throw Error('Load mapped telemetry first.')
  validateFit(p)
  const telemetry=JSON.stringify(d)
  if([connection.general,connection.voice.token].some(k=>k.length>=8&&telemetry.includes(k)))throw Error('Remove credential text from telemetry before exporting.')
  const payload=JSON.stringify({project:JSON.parse(config()),telemetry})
  if(new Blob([payload]).size>64*1024**2)throw Error('Project exceeds 64 MiB. Reduce the batch or use a private worker.')
  return payload
 }
 async function fit(){
  let payload:string
  try{payload=bundle()}catch(e){warn(message(e));return}
  tell('Preparing dataset…');warn('');say('')
  const job=runFit(payload,tell);stop(()=>job.cancel)
  try{
   const {report,archive}=await job.promise
   if(report.operator?.snapshot!==p.snapshot||JSON.stringify(report.split.validation)!==JSON.stringify(p.split.validation))throw Error('Unexpected evaluation split. Discarding this result.')
   const r={report,archive,time:Date.now(),project:p,id:crypto.randomUUID()}
   results([r,...runs]);choose(r.id);changed(true)
  }catch(e){warn(message(e));window.scrollTo(0,0)}finally{stop(undefined)}
 }
 const card=(entry:Saved)=><div className="projectItem" key={entry.id}>
  <Box/><div><h3>{entry.project.name}</h3><small>{entry.project.profile.robot||'Custom'} · {entry.runs.length} {entry.runs.length===1?'run':'runs'} · {stamp(entry.time)}</small></div>
  <div className="row">
   <button onClick={()=>{if(clearForNew())replace(empty(entry.project),'Data',entry)}}>Open</button>
   <button aria-label={'Duplicate '+entry.project.name} onClick={()=>void guard('Copying project',async()=>{
    store(await library({...entry,id:crypto.randomUUID(),time:Date.now(),project:{...entry.project,name:entry.project.name.slice(0,82)+' copy'}}))
   })}><Copy size={15}/></button>
   <button aria-label={'Delete '+entry.project.name} onClick={()=>{
    if(confirm('Delete this saved project, versions and local run archives?'))void guard('Deleting project',async()=>{
     store(await library(entry.id,entry.time));if(entry.id===key){identify('');setActive(empty());results([]);history([]);changed(false);configure(initial)}
    })
   }}><Trash2 size={15}/></button>
  </div>
 </div>
 const projectList=page==='Projects'
 const demo=!!t?.pack&&!!d&&['ur5','so101'].includes(p.source.kind)
 return <div className="ks cf">
  <header className="ksHeader"><a className="brand" href="/"><Brand/></a><span className="divide"/><button className="plain" disabled={!!cancel} onClick={()=>go('Projects')}>Studio</button>
   {!!key&&!projectList&&<><ChevronRight className="crumb" size={15}/><input disabled={!!cancel} className="titleInput" value={p.name} maxLength={90} aria-label="Project name" onChange={e=>update({...p,name:e.target.value})}/></>}
   <div className="row right">
    <a className="docs" href={repo} rel="noreferrer" target="_blank">Python SDK ↗</a>
    {!projectList&&key&&<button disabled={!!cancel||reviewDraft} className="primary" onClick={save} title={reviewDraft?'Apply or discard the review draft first.':'Save settings, decisions and private policy archives containing sample rows on this device'}><Save size={15}/>{saveCopy?'Save as copy':dirty||openedAt===undefined?'Save project':'Saved'}</button>}
   </div>
  </header>
  <div className={projectList?'lobby':'workspace'}>
   {!projectList&&<aside className="sidebar"><nav aria-label="Project steps" onFocus={e=>{if(e.target.matches(':focus-visible'))revealStep(e.target)}}>
    {pages.map((name,i)=>{
     const Icon=icons[i]
     return <button key={name} ref={page===name?step:null} aria-current={page===name?'page':undefined} disabled={!!cancel||name==='Review'&&!d} onClick={()=>go(name)}><Icon size={17}/>{name}</button>
    })}
    <button disabled={!!cancel||reviewDraft} onClick={()=>safe(()=>{
     const project=applyProfile()
     if(project)saveAs('project.json',config(project))
    })}><Download size={17}/>Export project</button>
    <small>Settings and decisions only</small>
   </nav><div className="footnote">Save stores settings, decisions, run ZIPs and sample rows in this browser. Original files and keys are excluded.</div></aside>}
   <main>
    {!projectList&&page!=='Connections'&&<div className="row spread topline">
     <small>{p.snapshot?'Version '+(versions.length+1)+' · '+p.snapshot.slice(0,10):'New project'} {dirty?' · unsaved':''}</small>
     <button disabled={!!cancel} className="plain mode" onClick={()=>go('Connections')}><KeyRound size={14}/>{connection.mode}{connection.mode==='Personal keys'&&!connection.consent?' · disabled':''}{connection.mode==='Shared trial'&&trial?' · '+trial.voice+' voice / '+trial.actions+' actions':''}</button>
    </div>}
    {connection.mode==='Shared trial'&&!trial&&!projectList&&page!=='Connections'&&<small>{checking?'Checking shared access…':'Shared access is unavailable. Use saved examples or connect your own account.'}</small>}
    {reviewDraft?<div className="row spread warn" role="status">Apply or discard your review before saving or exporting.
     <button onClick={()=>document.getElementById('review-decision')?.focus()}>Go to decision</button>
    </div>:(error||notice)&&<div className={'row spread '+(error?'warn':'success')} role={error?'alert':'status'}>{error||notice}<button aria-label="Dismiss" onClick={()=>{warn('');say('')}}><X size={14}/></button>
     {error===saveFailed&&<div className="stack">
      <div className="row">
       <button onClick={()=>safe(()=>saveAs('project.json',config()))}>Download settings and decisions</button>
       {!!d?.states.length&&p.profile.robot.trim()&&!!p.split.validation.length&&!!p.split.train.length&&
        <button onClick={()=>safe(()=>saveAs('experiment.kproject',bundle()))}>Download project with telemetry</button>}
       {latestRun&&<button onClick={()=>saveAs('kinetic-'+latestRun.id.slice(0,8)+'.zip',latestRun.archive)}>Download latest policies</button>}
      </div>
      <small>Keep original files separately. {latestRun&&'The policies use the most recent run for this dataset. Find earlier runs in History.'}</small>
     </div>}
    </div>}
    {projectList&&<>
     <div className="welcome"><div><small className="eyebrow">KINETIC STUDIO</small><h1>Robot learning projects</h1>
      <p className="intro">Start a new project with your own data, or open a recording below. Training runs in your browser.</p></div>
      <div className="row"><button onClick={()=>picker.current?.click()}><Upload size={16}/> Open project file</button>
       <input hidden type="file" ref={picker} accept=".json,.kproject,.zip" aria-label="Open exported project" onChange={e=>{const file=e.target.files?.[0];if(file)void guard('Validating configuration',()=>imported(file));e.target.value=''}}/>
       <button className="primary" onClick={create}><Plus size={17}/> New project</button></div>
     </div>
     {!key&&<div className="ks-own">
      <div><h2>Train on your own robot data</h2>
       <p>Start with CSV, JSONL, Parquet, a LeRobot folder or ZIP, or a public Hugging Face dataset. You’ll need at least two independent recordings with states and actions.</p></div>
      <button className="primary" onClick={create}><Upload size={17}/> Upload dataset</button>
     </div>}
     {key&&<div className="resume row spread"><div><b>{p.name}</b> · {dirty?'Unsaved workspace':'Current workspace'}</div><button onClick={()=>go(d?'Review':'Data')}>Resume <ArrowRight size={14}/></button></div>}
     <div className="row spread"><h2>Start with real recordings</h2><small>On-device fitting · no login required</small></div>
     <div className="exampleGrid">{examples.map(({type,id,name,desc,cam})=>
      <button className="recording" key={id} onClick={()=>{if(clearForNew())void guard('Loading recorded demonstrations',()=>example(type,id))}}>
       <div className="film"><video muted loop playsInline preload="metadata" autoPlay={!matchMedia('(prefers-reduced-motion: reduce)').matches} src={'/assets/field-'+type+'-'+id+'-'+cam+'.mp4#t=1.1'}/><span>{type==='ur5'?'UR5':'SO-101'} &nbsp; / &nbsp; EP {id}</span></div>
       <div className="recordText"><h3>{name} <ArrowRight size={19}/></h3><p>{desc}</p></div>
      </button>
     )}</div>
     <div className="row trialInfo"><AudioLines size={18}/><span>Live review with Sarvam · {checking?'Checking availability…':remainingText(trial)}</span></div>
     <div className="row spread"><h2>Saved on this browser</h2><small>{saved.length} projects</small></div>
     {saved.length?saved.map(card):<div className="empty"><FolderOpen size={23}/><p>Save a project to return to its decisions, versions and policy runs.</p></div>}
     <div className="row endLinks"><a href="/templates/kinetic_policy_client-1.1.0-py3-none-any.whl" download>Download Python SDK</a><a href="/cloud">Cloud fit</a><a href="/review?episode=14#voice">Voice review</a><a href="/train">Offline trainer</a><a href={repo}>Private worker ↗</a></div>
    </>}
    {page==='Data'&&<StudioData key={tabKey} active={current} setActive={edit} version={version} robot={()=>go('Robot & task')} review={review} guard={guard} importProject={imported} example={connectExample} config={config}/>}
    {page==='Robot & task'&&<RobotSetup p={p} draft={draft} set={editProfile} next={()=>go(d?'Review':'Data')}/>}
    {page==='Connections'&&<><StudioConnections c={connection} update={configure} trial={trial}/><button className="primary" onClick={()=>go(last)}>Back to {last} <ArrowRight size={15}/></button></>}
    {page==='Review'&&d&&<StudioReview key={tabKey} p={p} d={d} pack={demo?t?.pack:undefined} files={current.files} id={episode} pick={pickEpisode} update={update} onDraftChange={markReviewDraft} discard={discardReview} access={active.access} voice={active.voice} settings={()=>go('Connections')} train={()=>go('Train & compare')}/>}
    {page==='Train & compare'&&<StudioFit key={currentRun?.id??tabKey} p={p} update={update} fit={fit} cancel={cancel} connected={!!d?.states.length} setup={area=>go(area)} progress={progress} run={currentRun} previous={prev} access={active.access} agent={active.agent} exportBundle={()=>safe(()=>saveAs('experiment.kproject',bundle()))}/>}
    {page==='History'&&<>
     <h1>Run history</h1><p className="intro">Open a result to inspect both checkpoints. Restoring a version requires reconnecting its original data.</p>
     <section className="panel stack"><h2>Policy runs · {runs.length}</h2>
      {runs.length===0?<p>Fit both policies to record a run here.</p>:<p>Validation error for unfiltered → curated training data. Lower is better.</p>}
      {runs.map(r=><div className="row spread step" key={r.id}>
       <div><h3>{score(r.report.models.unfiltered.nmae)} → {score(r.report.models.curated.nmae)}</h3><small>{r.project.snapshot.slice(0,10)} · {r.project.fit.epochs} epochs · seed {r.project.fit.seed} · {r.project.decisions.length} {r.project.decisions.length===1?'decision':'decisions'} · {r.project.assets.length} {r.project.assets.length===1?'attachment':'attachments'} · {stamp(r.time)}</small></div>
       <div className="row"><button onClick={()=>{choose(r.id);go('Train & compare')}}>Open run</button>
       <button onClick={()=>saveAs('kinetic-policy.zip',r.archive)}><Download size={16}/> ZIP</button>
       <button onClick={()=>restoreRun(r)}>Restore settings</button></div>
      </div>)}
     </section>
     <section className="panel stack"><h2>Previous datasets · {versions.length}</h2>
      {versions.map((v,i)=><div className="row spread" key={i}><small>{v.source.label} · {v.snapshot.slice(0,10)}</small>
       <button onClick={()=>{version(empty({...v,name:p.name}));go('Data')}}>Restore version</button></div>)}</section>
    </>}
   </main>
  </div>
  {pending&&<div className="busy" role="status"><div><span className="spin"/>{pending}…</div></div>}
 </div>
}
