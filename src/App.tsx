import {LanguageReport,PairingReport} from './Language.tsx'
import {ReviewInsights} from './ReviewInsights.tsx'
import {RecoveryPanel} from './RecoveryPanel.tsx'
import {QAPanel} from './QAPanel.tsx'
import {VerifyPanel} from './VerifyPanel.tsx'
import {triage,nextBatchTake} from './batch.ts'
import React,{lazy,Suspense,useEffect,useState,useMemo,useRef} from 'react'
import {Brand} from './Brand.tsx'
import type {Dataset} from './desk.ts'
import {scenarios as allScenes} from './scene.ts'
import {PanelTop,Clapperboard,FolderCheck,ChartSpline,SquarePlay,Users,AudioLines,Microscope,ArrowUpRight} from 'lucide-react'
import {Activity,ArrowLeft,ArrowRight,Camera,CheckCircle2,ChevronRight,Download,FlaskConical,Inbox,Plus,Upload,Trash2} from 'lucide-react'
import {Player,shortId,StatusPill,TaskLine} from './view.tsx'
import {listQueue,saveTake,readTake,removeTake,exportIndex,type QueueEntry} from './storage.ts'
import {type Take,unpack,download} from './archive.ts'
import type {RetryTarget} from './Capture.tsx'
import {type Command,cap,titles} from './domain.ts'
import {simulate,offscreen,motionScenarios as scenarios,type Scene} from './scene.ts'
import {ContinuityReport} from './ContinuityReport.tsx'
import {evaluate} from './engine.ts'
import fixture from './fixture.json'
import './style.css'
import './station.css'
function missingSection(){
 return {default:()=> <div className="notice" role="alert">Could not load this section. Check the station and reload.
  <button className="sub" onClick={()=>window.location.reload()}>Reload station</button></div>}
}
const Overview=lazy(()=>import('./Overview.tsx').then(m=>({default:m.Overview})).catch(missingSection))
const Live=lazy(()=>import('./Capture.tsx').catch(missingSection))
const Workspace=lazy(()=>import('./Workspace.tsx').then(m=>({default:m.Workspace})).catch(missingSection))
const SampleStation=lazy(()=>import('./SampleStation.tsx').catch(missingSection))
const Recorder=lazy(()=>import('./Recorder.tsx').then(m=>({default:m.Recorder})).catch(missingSection))
const TrajectoryAudit=lazy(()=>import('./TrajectoryAudit.tsx').catch(missingSection))
const nav=['Overview','Trajectories','Review','Capture','Recorder','Replay','Validation','Workspace'] as const
const icon={Overview:PanelTop,Trajectories:ChartSpline,Capture:Clapperboard,Review:FolderCheck,Workspace:Users,Recorder:AudioLines,Replay:SquarePlay,Validation:Microscope}
const stationRoute=()=>nav.find(k=>k.toLowerCase()===new URLSearchParams(location.search).get('station'))??'Overview'
function replayScene():Scene{
 const k=new URLSearchParams(location.search).get('scene')
 return k&&Object.hasOwn(allScenes,k)?k as Scene:'detour'
}
type Route=typeof nav[number]
const command={...fixture,task:{object:'red',bin:'blue'},source:'Fixture'} as const
function Demo({scene,change,enabled,save,select,live}:{scene:Scene,change:(s:Scene)=>void,enabled:boolean,save:(t:Take)=>Promise<void>,select:(t:Take)=>void,live:()=>void}){
 const c=useMemo(()=>({scene,origin:'fixture' as const,command,samples:simulate(offscreen(),scene,command.task)}),[scene])
 return <Player key={scene} c={c} scene={scene} change={change} enabled={enabled} save={save} select={select} retry={()=>scene==='clean'?live():change('clean')}/>
}
type BenchRow={profile:string,scene:Scene,object:string,bin:string,expected:string,observed:string,baseline:boolean,reason:string}
type AlignmentBench=typeof import('../public/registration.json')
function RegistrationReport(){
 const [data,load]=useState<AlignmentBench>(),[failed,fail]=useState(false)
 useEffect(()=>{
  fetch('/registration.json').then(r=>r.json()).then(load).catch(()=>fail(true))
 },[])
 if(!data)return failed?<p>Alignment results unavailable. Run npm run bench:registration and rebuild.</p>:null
 const {rows,stats}=data
 return <details className="language">
  <summary>Camera movement · {stats.flagged}/{stats.sustained} sustained shifts flagged</summary>
  <p>Across {stats.total} synthetic transfers, the color tracker marked {stats.motionReady} of {stats.sustained} sustained shifts ready. Grayscale registration held {stats.flagged} of those {stats.sustained} trials and held {stats.falseHolds} of {stats.stable} stable trials. {stats.matched}/{stats.total} alignment decisions matched the test labels, including inconclusive cases.</p>
  <p>These tests render the printable mat and JPEG-compress 19 frames for each task and condition. They measure controlled translations. To see the review workflow, try Capture → Camera bump with red to blue.</p>
  <div className="scroll"><table><thead><tr><th>Condition</th><th>Expected</th><th>Matched</th><th>Motion ready</th><th>Peak shift</th></tr></thead>
   <tbody>{[...new Set(rows.map(r=>r.condition))].map(c=>{
    const items=rows.filter(r=>r.condition===c),peaks=items.flatMap(r=>r.peakPx===null?[]:[r.peakPx])
    return <tr key={c}><td>{c}</td><td>{cap(items[0].expected)}</td><td>{items.filter(r=>r.state===r.expected).length} / {items.length}</td>
     <td>{items.filter(r=>r.motion==='ready').length} / {items.length}</td><td>{items[0].expected==='unknown'||!peaks.length?'Unresolved':Math.max(...peaks)+' px'}</td></tr>
   })}</tbody>
  </table></div>
  <a href="/registration.json" download="kinetic-alignment-trials.json" className="secondary"><Download/> Download alignment trials</a>
 </details>
}
function Bench({go}:{go:(s:Scene)=>void}){
 const [rows,set]=useState<BenchRow[]>([]),[filter,pick]=useState('All conditions'),[err,fail]=useState(false)
 useEffect(()=>{fetch('/bench.json').then(r=>r.json()).then(j=>set(j.rows)).catch(()=>fail(true))},[])
 const group=rows.filter(r=>filter==='All conditions'||r.profile===filter)
 const bad=group.filter(r=>r.expected!=='ready'),good=group.filter(r=>r.expected==='ready')
 const stats=[['Trials',group.length],['Correct verdicts',group.filter(r=>r.expected===r.observed).length+' / '+group.length],['False approvals',bad.filter(r=>r.observed==='ready').length+' / '+bad.length],['Final-frame misses',bad.filter(r=>r.baseline).length+' / '+bad.length]]
 return <div className="panel bench">
 <div className="row"><h2>Pixel-to-verdict tests</h2><select aria-label="Test condition" value={filter} onChange={e=>pick(e.target.value)}>{['All conditions',...new Set(rows.map(r=>r.profile))].map(c=><option key={c}>{c}</option>)}</select></div>
 <p>Controlled simulations · Six trajectories, four task combinations and eight camera conditions. The detector reads rendered pixels. The expected labels are used only for scoring.</p>
 {err?<p>Results unavailable. Run npm run bench and rebuild.</p>:<><div className="stats">{stats.map(([n,v])=><div key={n}><small>{n}</small><strong>{v}</strong></div>)}</div>
 <div className="scroll"><table><thead><tr><th>Scene</th><th>Trials</th><th>Expected</th><th>Exact</th><th>Final-frame passes</th><th>Example</th></tr></thead>
 <tbody>{(Object.keys(scenarios) as (keyof typeof scenarios)[]).map(scene=>{
  const g=group.filter(r=>r.scene===scene)
  return <tr key={scene}><td>{scenarios[scene]}</td><td>{g.length}</td><td>{cap(g[0]?.expected||'—')}</td><td>{g.filter(r=>r.expected===r.observed).length}/{g.length}</td><td>{g.filter(r=>r.baseline).length}</td><td><button onClick={()=>go(scene)}>Replay <ArrowRight/></button></td></tr>
 })}</tbody></table></div>
 <p>{good.filter(r=>r.observed==='ready').length} of {good.length} clean trials passed. The final-frame baseline checks only where the requested block ends. Simulations share the station geometry. Physical accuracy and latency remain unmeasured.</p></>}
 <ContinuityReport replay={()=>go('return')}/>
 <RegistrationReport/>
 <PairingReport/>
 <LanguageReport/>
 <div className="source"><a className="secondary" href="/bench.json" download="kinetic-benchmark.json"><Download/> Raw results</a><a className="primary" href="/bench.html" target="_blank" rel="noreferrer">Physical test bench <ArrowRight/></a></div></div>
}
function App(){
 const [route,navTo]=useState<Route>(stationRoute),[scene,change]=useState<Scene>(replayScene),[takes,set]=useState<QueueEntry[]>([]),[stored,choose]=useState<Take>(),[parent,retry]=useState<RetryTarget>(),[message,notify]=useState(''),[enabled,enable]=useState(false),[filter,filterBy]=useState('all')
 const [replacement,prepareRetry]=useState<{projectId:string,takeId:string}>()
 const sequence=useRef(0),revision=useRef(0)
 const [batch,batchBy]=useState('')
 const [handoff,sendBatch]=useState('')
 const [edition,identify]=useState<'loading'|'station'|'review'|'offline'>('loading')
 const teamAvailable=edition==='station'
 const desk=useRef<Dataset|undefined>(undefined)
 // Keep a project save in progress from being discarded during a full navigation.
 useEffect(()=>{
  function before(e:BeforeUnloadEvent){
   const data=desk.current
   if(data?.pendingLabels?.needsFile||data?.project&&data.checks!==data.project.saved){e.preventDefault();e.returnValue=true}
  }
  window.addEventListener('beforeunload',before)
  return ()=>window.removeEventListener('beforeunload',before)
 },[])
 const [input,importFile]=useState<File>()
 const [loading,pending]=useState(false),[exporting,busy]=useState(false)
 const [usage,quota]=useState<{occupied:number,available:number}>()
 async function refresh(){
  const token=++revision.current
  try{
   const list=await listQueue()
   if(token===revision.current)set(list)
  }catch(e){notify((e as Error).message)}
 }
 useEffect(()=>{
  void refresh()
  fetch('/api/status').then(r=>r.json()).then(s=>{enable(s.configured&&s.usage<s.budget);identify(s.edition==='station'?'station':'review')}).catch(()=>{enable(false);identify('offline')})
  function focus(){if(document.visibilityState==='visible')void refresh()}
  document.addEventListener('visibilitychange',focus)
  return ()=>document.removeEventListener('visibilitychange',focus)
 },[])
 useEffect(()=>{
  if(route!=='Review'||stored||!navigator.storage?.estimate)return
  let cancelled=false
  navigator.storage.estimate().then(({usage,quota:limit})=>{
   if(!cancelled&&usage!=null&&limit!=null)quota({occupied:usage,available:Math.max(limit-usage,0)})
  }).catch(()=>{})
  return ()=>{cancelled=true}
 },[route,takes,stored])
 const pick=(next:Route,fromHistory=false)=>{
  if(!fromHistory&&next!==stationRoute())history.pushState(null,'',next==='Overview'?'/?station':'/?station='+next.toLowerCase())
  importFile(undefined)
  sequence.current++;pending(false);navTo(next);choose(undefined);retry(undefined);prepareRetry(undefined);notify('');sendBatch('');if(next!=='Review')batchBy('');window.scrollTo(0,0)}
 useEffect(()=>{
  const back=()=>{pick(stationRoute(),true);change(replayScene())}
  window.addEventListener('popstate',back)
  return ()=>window.removeEventListener('popstate',back)
 },[])
 useEffect(()=>{
  document.title='Kinetic — '+(route==='Overview'?'Station':route)
 },[route])
 useEffect(()=>{
  if(route==='Replay'&&stationRoute()==='Replay'&&scene!==replayScene())
   history.replaceState(null,'','/?station=replay&scene='+encodeURIComponent(scene))
 },[route,scene])
 function reviewBatch(id:string){pick('Review');filterBy('all');batchBy(id)}
 const select=async(t:Take)=>{
  pick('Review')
  const token=sequence.current
  pending(true)
  try{
   const loaded=await readTake(t.id)
   if(token===sequence.current)choose(loaded)
  }catch(e){
   if(token===sequence.current){notify((e as Error).message);void refresh()}
  }finally{if(token===sequence.current)pending(false)}
 }
 async function update(write:()=>Promise<QueueEntry[]>){
  const token=++revision.current
  try{const rows=await write();if(token===revision.current)set(rows);else void refresh()}
  catch(e){notify((e as Error).message);void refresh();throw e}
 }
 const save=(t:Take)=>update(()=>saveTake(t))
 async function erase(t:Take){
  const n=takes.filter(item=>item.parent===t.id).length
  if(!confirm('Remove this take and its frames from this browser?'+(n?' This leaves '+n+' linked retries without a local parent.':'')))return
  const token=sequence.current
  try{await update(()=>removeTake(t));if(sequence.current===token)pick('Review')}catch{/* update already displays the error */}
 }
 async function index(){
  busy(true);notify('')
  try{
   const rows=await exportIndex()
   if(rows.length)download('accepted.json',JSON.stringify(rows,null,2))
   else notify('No accepted recordings remain. Refresh the queue.')
  }catch(e){notify((e as Error).message)}finally{busy(false);void refresh()}
 }
 async function load(file:File){
  const token=sequence.current
  try{
   if(file.size>32*1024*1024)throw Error()
   const t=await unpack(await file.text())
   if(takes.some(x=>x.id===t.id)){notify('This ID already exists. No local file was overwritten.');return}
   const pending={...t,audit:undefined,review:'pending' as const,reviewedAt:undefined,note:''}
   await save(pending);if(token===sequence.current)void select(pending)
  }catch{notify('Import failed. Check the version, checksum, size and evidence.')}
 }
 const accepted=takes.filter(t=>t.review==='accepted'&&(t.origin==='camera'||t.origin==='video'))
 const mib=(n:number)=>(n/1048576).toFixed(1)+' MiB'
 const media=takes.reduce((sum,t)=>sum+t.jpegBytes,0)
 const batches=new Map<string,number>()
 for(const t of takes)if(t.batch)batches.set(t.batch.id,(batches.get(t.batch.id)??0)+1)
 const scope=batches.has(batch)?batch:''
 const scoped=scope?takes.filter(t=>t.batch?.id===scope).sort((a,b)=>a.batch!.item-b.batch!.item):takes
 const subset=scoped.filter(t=>filter==='all'||t.review===filter)
 const next=nextBatchTake(takes,stored)
 return <div className="station" data-view={route}>
 <header className="station-rail">
  <a href="/" aria-label="Kinetic home"><Brand/></a>
  <nav aria-label="Station">
   {nav.filter(n=>n!=='Workspace'||teamAvailable).map(n=>{
    const Glyph=icon[n]
    const category=n==='Overview'?'Analysis':n==='Capture'?'Collection':n==='Replay'?'Simulation':n==='Workspace'?'Team':''
    return <React.Fragment key={n}>{category&&<span className="station-category">{category}</span>}<button onClick={()=>pick(n)} aria-current={route===n?'page':undefined}>
     <Glyph aria-hidden="true"/>{n}{n==='Review'&&takes.length>0&&<em>{takes.length}</em>}
    </button></React.Fragment>
   })}
  </nav>
  <div className="station-meta">
   <a href="/?station=projects">Projects <ArrowUpRight/></a>
   <a href="/?sample">Sample review <ArrowUpRight/></a>
   <span><b/>{edition==='review'?'Offline reviewer':edition==='loading'?'Connecting':enabled?'Sarvam configured':'Local mode'}</span>
  </div>
 </header>
 <main className="station-main">
 {route!=='Overview'&&<div className="row title"><div>
 <div className="eyebrow">KINETIC <ChevronRight size={12}/> {edition==='review'?'OFFLINE REVIEWER':'LOCAL STATION'}</div>
 <h1>{{Trajectories:'Trajectory audit',Replay:'Demonstration replay',Capture:'Capture a take',Review:stored?'Review evidence':'Review queue',Workspace:'Team workspace',Recorder:'Recorder sync',Validation:'Validation lab'}[route]}</h1>
 {route==='Replay'&&<p className="replay-intro">Check the operator’s instruction against the full motion before a take enters a training dataset.</p>}</div>
 {route==='Trajectories'?null:route==='Replay'?<div className="replay-actions">
  <a className="primary" href="/?sample"><FlaskConical/> Try a sample review</a>
  <button className="secondary" onClick={()=>pick('Capture')}><Plus/> New capture</button>
 </div>:route==='Review'&&stored?<button className="secondary" onClick={()=>pick('Review')}><ArrowLeft/> {scope?'Batch queue':'All takes'}</button>:route!=='Capture'?<button className="primary" onClick={()=>pick('Capture')}><Plus/> New capture</button>:<span className="chip"><Camera size={15}/> One transfer per clip</span>}
 </div>}
 {message&&<p className="notice" role="alert">{message}</p>}
 {route==='Overview'&&<Suspense fallback={<p role="status">Opening dataset…</p>}><Overview cache={desk} go={(file,kind)=>{
   pick(kind)
   if(!file&&kind==='Trajectories'&&!desk.current?.field)history.replaceState(null,'','/?station=trajectories&example=1')
   importFile(file)
 }}/></Suspense>}
 {route==='Trajectories'&&<Suspense fallback={<p role="status">Opening trajectory audit…</p>}><TrajectoryAudit initialFile={input} linked={desk.current?.field?desk.current:undefined}/></Suspense>}
 {route==='Replay'&&<Demo {...{scene,change,enabled,save,select}} live={()=>pick('Capture')}/>}
 {route==='Capture'&&<Suspense fallback={<p role="status">Opening capture…</p>}><Live initialVideo={input} enabled={enabled} parent={parent} save={t=>update(()=>saveTake(t,!t.batch))} open={select} reviewBatch={reviewBatch}
  returnToProject={(projectId,takeId)=>{pick('Workspace');prepareRetry({projectId,takeId})}}/></Suspense>}
 {route==='Review'&&(loading?<p className="notice" role="status">Loading and validating evidence…</p>:stored?<>
  {stored.batch&&<div className="row batch-scope">
   <button className="sub" onClick={()=>reviewBatch(stored.batch!.id)}>Batch {stored.batch.id.slice(0,7)} · Clip {stored.batch.item} of {stored.batch.total}</button>
   <strong>Source SHA-256 · {stored.batch.sha256.slice(0,12)}…</strong>
   {next&&<button className="secondary" onClick={()=>select(next)}>Next pending · {next.batch!.item} <ArrowRight/></button>}
  </div>}
  <Player key={stored.id} c={stored} stored={stored} enabled={enabled} save={save} select={select} retry={()=>{pick('Capture');retry({id:stored.id,origin:stored.origin,command:stored.command})}}/>
  {stored.parent&&!takes.some(t=>t.id===stored.parent)&&<p className="notice">Parent {stored.parent.slice(0,7)} is missing from this local queue. A team link is visible only in a project containing both attempts.</p>}
  <div className="row links">{takes.filter(t=>t.id===stored.parent||t.parent===stored.id).map(t=><button key={t.id} className="sub" onClick={()=>select(t)}>{stored.parent===t.id?'Parent':'Retry'} · {shortId(t)} <ArrowRight/></button>)}<button className="sub danger" onClick={()=>erase(stored)}><Trash2/> Delete local take</button></div>
 </>:<section className="panel bench">
 <div className="row archive-summary"><span>{takes.length} takes · {mib(media)} encoded frames{usage?' · '+mib(usage.available)+' estimated site space left':''}</span><button onClick={()=>void refresh()}>Refresh queue</button></div>
 {usage&&usage.available<32*1024*1024&&<p className="notice">Local storage is almost full. Export important takes before clearing space.</p>}
 <RecoveryPanel/>
 {batches.size>0&&<div className="row batch-scope">
  <select aria-label="Review batch" value={scope} onChange={e=>{batchBy(e.target.value);filterBy('all')}}>
   <option value="">All takes</option>
   {[...batches].map(([id,n])=><option value={id} key={id}>Batch {id.slice(0,7)} · {n} {n===1?'take':'takes'}</option>)}
  </select>
  {scope&&<span>{scoped.filter(t=>t.review==='pending').length} awaiting review · {scoped.filter(t=>triage(t)==='hold').length} on hold</span>}
  {scope&&teamAvailable&&<button className="secondary" onClick={()=>{pick('Workspace');sendBatch(scope)}}><Upload/> Prepare team review</button>}
 </div>}
 <ReviewInsights key={scope} takes={scoped} select={select}/>
 <QAPanel key={'qa-'+scope} scope={scope} takes={scoped}/>
 <VerifyPanel/>
 <div className="row"><div className="switch">{['all','pending','accepted','excluded'].map(x=><button key={x} className={filter===x?'selected':''} onClick={()=>filterBy(x)}>{cap(x)}</button>)}</div>
 <div className="source"><label className="secondary"><Upload/> Import evidence<input type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);e.target.value=''}}/></label>
 <button className="secondary" disabled={!accepted.length||exporting} onClick={index}><Download/> {scope?'All accepted':'Accepted index'} ({accepted.length})</button></div></div>
 {!subset.length&&<div className="empty"><Inbox size={40}/><h2>No {filter==='all'?'':filter} takes yet</h2><p>Record a transfer or save a simulation to rehearse the review workflow.</p><button className="primary" onClick={()=>pick('Replay')}>Explore replay <ArrowRight/></button></div>}
 {subset.map(t=><button key={t.id} className="take" onClick={()=>select(t)}><div><small>{t.batch?'#'+t.batch.item+' · ':''}{shortId(t)} · {t.origin==='fixture'||t.origin==='test'?'SIMULATION':t.origin.toUpperCase()}</small><p>{new Date(t.created).toLocaleString()}</p></div><TaskLine task={t.command.task}/>{t.result.status==='ready'&&triage(t)==='hold'||t.audit?.level==='discrepancy'?<span className="chip block">Audit hold</span>:t.review==='pending'&&triage(t)==='inspect'?<span className="chip review">Inspect</span>:<StatusPill status={t.result.status}/>}<span>{cap(t.review)}</span><ChevronRight/></button>)}
 <p className="footnote">Stored on this device only. Accepted index excludes simulations. Import verifies the checksum and replays the decision. Imported files require fresh review.</p>
 </section>)}
 {route==='Recorder'&&<Suspense fallback={<p role="status">Opening recorder…</p>}><Recorder takes={takes}/></Suspense>}
 {route==='Validation'&&<Bench go={s=>{change(s);pick('Replay')}}/>}
 {route==='Workspace'&&!teamAvailable&&<p className="notice">{edition==='loading'?'Connecting…':'Team review requires the full station. Personal review is available on this device.'}</p>}
 {route==='Workspace'&&teamAvailable&&<Suspense fallback={<p role="status">Opening workspace…</p>}><Workspace guest={()=>pick('Overview')} takes={takes} handoff={handoff} replacement={replacement}
   retry={({takeId,projectId,origin,task})=>{
    pick('Capture')
    retry({id:takeId,projectId,origin,command:{source:'Local',task,text:'Move the '+task.object+' block into the '+task.bin+' bin.'}})
   }}/></Suspense>}
 <footer><span>Kinetic</span><span>Local processing · {edition==='review'?'Portable edition':'Single station'}</span></footer>
 </main></div>
}
// Open the rehearsal without mounting the normal station, its personal
// queue, account navigation or capture code. The URL contains no token.
function Rehearsal(){
 return <>
  <header><div className="wrap bar sample-bar">
   <div className="logo"><Brand/></div>
   <div className="connection"><b className="up"/> Synthetic examples</div>
  </div></header>
  <main className="wrap"><Suspense fallback={<p role="status">Opening sample review…</p>}><SampleStation/></Suspense></main>
 </>
}
export default function Station(){
 return new URLSearchParams(location.search).has('sample')?<Rehearsal/>:<App/>
}
