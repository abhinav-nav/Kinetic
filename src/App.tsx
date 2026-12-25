import {LanguageReport} from './Language.tsx'
import {ReviewInsights} from './ReviewInsights.tsx'
import {Recorder} from './Recorder.tsx'
import React,{useEffect,useState,useMemo} from 'react'
import {createRoot} from 'react-dom/client'
import {Activity,ArrowLeft,ArrowRight,Camera,CheckCircle2,ChevronRight,Download,FlaskConical,Inbox,Plus,Upload,Trash2} from 'lucide-react'
import {Player,shortId,StatusPill,TaskLine} from './view.tsx'
import {type Take,transact,unpack,download,acceptedIndex} from './archive.ts'
import {type Command,cap,titles} from './domain.ts'
import {simulate,offscreen,scenarios,type Scene} from './scene.ts'
import {evaluate} from './engine.ts'
import Live from './Capture.tsx'
import fixture from './fixture.json'
import './style.css'
const nav=['Replay','Capture','Review','Recorder','Validation'] as const
type Route=typeof nav[number]
const command={...fixture,task:{object:'red',bin:'blue'},source:'Fixture'} as const
function Demo({scene,change,enabled,save,select,live}:{scene:Scene,change:(s:Scene)=>void,enabled:boolean,save:(t:Take)=>Promise<void>,select:(t:Take)=>void,live:()=>void}){
 const c=useMemo(()=>({scene,origin:'fixture' as const,command,samples:simulate(offscreen(),scene,command.task)}),[scene])
 return <Player key={scene} c={c} scene={scene} change={change} enabled={enabled} save={save} select={select} retry={()=>scene==='clean'?live():change('clean')}/>
}
type BenchRow={profile:string,scene:Scene,object:string,bin:string,expected:string,observed:string,baseline:boolean,reason:string}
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
 <tbody>{(Object.keys(scenarios) as Scene[]).map(scene=>{
  const g=group.filter(r=>r.scene===scene)
  return <tr key={scene}><td>{scenarios[scene]}</td><td>{g.length}</td><td>{cap(g[0]?.expected||'—')}</td><td>{g.filter(r=>r.expected===r.observed).length}/{g.length}</td><td>{g.filter(r=>r.baseline).length}</td><td><button onClick={()=>go(scene)}>Replay <ArrowRight/></button></td></tr>
 })}</tbody></table></div>
 <p>{good.filter(r=>r.observed==='ready').length} of {good.length} clean trials passed. The final-frame baseline checks only where the requested block ends. Simulations share the station geometry. Physical accuracy and latency remain unmeasured.</p></>}
 <LanguageReport/>
 <div className="source"><a className="secondary" href="/bench.json" download="kinetic-benchmark.json"><Download/> Raw results</a><a className="primary" href="/bench.html" target="_blank" rel="noreferrer">Physical test bench <ArrowRight/></a></div></div>
}
function App(){
 const [route,navTo]=useState<Route>('Replay'),[scene,change]=useState<Scene>('detour'),[takes,set]=useState<Take[]>([]),[selected,choose]=useState<string>(),[parent,retry]=useState<Take>(),[message,notify]=useState(''),[enabled,enable]=useState(false),[filter,filterBy]=useState('all')
 useEffect(()=>{
  transact().then(set).catch(()=>notify('Local archive unavailable.'))
  fetch('/api/status').then(r=>r.json()).then(s=>enable(s.configured&&s.usage<s.budget)).catch(()=>enable(false))
 },[])
 const pick=(next:Route)=>{navTo(next);choose(undefined);retry(undefined);notify('');window.scrollTo(0,0)}
 const select=(t:Take)=>{pick('Review');choose(t.id)}
 const save=async(t:Take)=>{try{set(await transact(t))}catch{notify('Local write failed. Check available storage.');throw Error('Storage failed')}}
 const stored=takes.find(t=>t.id===selected)
 async function load(file:File){
  try{
   if(file.size>32*1024*1024)throw Error()
   const t=await unpack(await file.text())
   if(takes.some(x=>x.id===t.id)){notify('This ID already exists. No local file was overwritten.');return}
   const pending={...t,audit:undefined,review:'pending' as const,reviewedAt:undefined,note:''}
   await save(pending);select(pending)
  }catch{notify('Import failed. Check the version, checksum, size and evidence.')}
 }
 const accepted=acceptedIndex(takes)
 const subset=takes.filter(t=>filter==='all'||t.review===filter)
 return <>
 <header><div className="wrap bar">
 <button className="logo" onClick={()=>pick('Replay')}><svg width="32" height="32" viewBox="0 0 32 32">{[0,9,18].map(n=><path key={n} d={'M'+(n+1)+' 28L'+(n+11)+' 4'} stroke="currentColor" strokeWidth={5}/>)}</svg>Kinetic</button>
 <nav>{nav.map(n=><button key={n} onClick={()=>pick(n)} aria-current={route===n?'page':undefined}>{n}{n==='Review'&&takes.length>0&&<em>{takes.length}</em>}</button>)}</nav>
 <div className="connection"><b className={enabled?'up':''}/>{enabled?'Sarvam configured':'Local mode'}</div>
 </div></header>
 <main className="wrap">
 <div className="row title"><div>
 <div className="eyebrow">STATION 01 <ChevronRight size={12}/> TABLETOP SORTING</div>
 <h1>{{Replay:'Evidence replay',Capture:'Capture a take',Review:stored?'Review evidence':'Review queue',Recorder:'Recorder sync',Validation:'Validation lab'}[route]}</h1></div>
 {route==='Review'&&stored?<button className="secondary" onClick={()=>pick('Review')}><ArrowLeft/> All takes</button>:route!=='Capture'?<button className="primary" onClick={()=>pick('Capture')}><Plus/> New capture</button>:<span className="chip"><Camera size={15}/> Single transfer</span>}
 </div>
 {message&&<p className="notice" role="alert">{message}</p>}
 {route==='Replay'&&<Demo {...{scene,change,enabled,save,select}} live={()=>pick('Capture')}/>}
 {route==='Capture'&&<Live enabled={enabled} parent={parent} save={save} open={select}/>}
 {route==='Review'&&(stored?<>
  <Player key={stored.id} c={stored} stored={stored} enabled={enabled} save={save} select={select} retry={()=>{pick('Capture');retry(stored)}}/>
  <div className="row links">{takes.filter(t=>t.id===stored.parent||t.parent===stored.id).map(t=><button key={t.id} className="sub" onClick={()=>select(t)}>{stored.parent===t.id?'Parent':'Retry'} · {shortId(t)} <ArrowRight/></button>)}<button className="sub danger" onClick={async()=>{if(confirm('Remove this take and its frames from this browser?')){set(await transact(stored.id));pick('Review')}}}><Trash2/> Delete local take</button></div>
 </>:<section className="panel bench">
 <ReviewInsights takes={takes} select={select}/>
 <div className="row"><div className="switch">{['all','pending','accepted','excluded'].map(x=><button key={x} className={filter===x?'selected':''} onClick={()=>filterBy(x)}>{cap(x)}</button>)}</div>
 <div className="source"><label className="secondary"><Upload/> Import evidence<input type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);e.target.value=''}}/></label>
 <button className="secondary" disabled={!accepted.length} onClick={()=>download('accepted.json',JSON.stringify(accepted,null,2))}><Download/> Accepted index ({accepted.length})</button></div></div>
 {!subset.length&&<div className="empty"><Inbox size={40}/><h2>No {filter==='all'?'':filter} takes yet</h2><p>Record a transfer or save a simulation to rehearse the review workflow.</p><button className="primary" onClick={()=>pick('Replay')}>Explore replay <ArrowRight/></button></div>}
 {subset.map(t=><button key={t.id} className="take" onClick={()=>select(t)}><div><small>{shortId(t)} · {t.origin==='fixture'||t.origin==='test'?'SIMULATION':t.origin.toUpperCase()}</small><p>{new Date(t.created).toLocaleString()}</p></div><TaskLine task={t.command.task}/><StatusPill status={t.result.status}/><span>{cap(t.review)}</span><ChevronRight/></button>)}
 <p className="footnote">Stored on this device only. Accepted index excludes simulations. Import verifies the checksum and replays the decision. Imported files require fresh review.</p>
 </section>)}
 {route==='Recorder'&&<Recorder takes={takes}/>}
 {route==='Validation'&&<Bench go={s=>{change(s);pick('Replay')}}/>}
 <footer><span> Kinetic · Station 01</span><span><Activity size={14}/> Local motion analysis &nbsp; / &nbsp; v0.1</span></footer>
 </main></>
}
createRoot(document.getElementById('root')!).render(<App/>)

