import {robotArchive,robotFolder,type RobotArchive} from './robotArchive.ts'
import {useMemo,useState} from 'react'
import {ArrowDown,ArrowRight,ArrowUp,Check,FolderOpen,Upload,X} from 'lucide-react'
import {zipSync,strToU8} from 'fflate'
import {digest} from './fileDigest.ts'
import {languages} from './operatorLanguages.ts'
import {preset,roles,steps,saveAs,sha,splitOf,importDecisions,type Project,type Dataset,type Asset,type Profile} from './studioProject.ts'
import {attach,normalize,checkCadence,estimatedHz,inspect,splitFiles,kindOf,guess,local,partitionKey,validationGroups,type Table} from './projectImport.ts'
import type {FileMap} from './StudioReview.tsx'
import {num} from './StudioFit.tsx'
export type Active={p:Project,d?:Dataset,t?:Table,files:FileMap,originals:File[]}
const size=(bytes:number)=>bytes<1e6?(bytes/1e3).toFixed(1)+' KB':(bytes/1e6).toFixed(2)+' MB'
const labels={skip:'Ignore',state:'State',action:'Action',fps:'FPS',episode:'Episode',frame:'Frame',group:'Recording group',time:'Time',task:'Task label',split:'Split'}
function MappingPanel({t,p,connected,apply,close}:{t:Table,p:Project,connected?:Dataset,apply:(a:{data:Dataset,project:Project})=>void,close:()=>void}){
 const [showFields,expand]=useState(()=>!matchMedia('(max-width: 720px)').matches)
 const [mapping,map]=useState(t.mapping),[fps,rate]=useState(t.fps)
 const key=partitionKey(t.source.digest,mapping)
 const [selection,choose]=useState(()=>connected&&connected.source===t.source.digest?
  {key:partitionKey(connected.source,p.mapping),groups:validationGroups(connected)}:undefined)
 const held=selection?.key===key?selection.groups:undefined
 const [error,warn]=useState(''),[busy,wait]=useState(false)
 const infer=!t.meta&&!mapping.some(m=>m.role==='fps')
 const estimate=useMemo(()=>infer?estimatedHz(t.rows,mapping):undefined,[infer,t.rows,mapping])
 const check=useMemo(()=>{
  try{return {d:checkCadence(normalize(t,mapping,fps,held))}}catch(e){return {error:(e as Error).message}}
 },[t,mapping,fps,held])
 const groups=[...new Set(check.d?.episodes.map(e=>e.group))]
 const validation=new Set(check.d?.episodes.filter(e=>e.split==='validation').map(e=>e.group))
 const fixed=!!t.meta||!!t.fileSplit||mapping.some(m=>m.role==='split'&&t.rows.some(r=>r[m.field]))
 function edit(i:number,m:Partial<Project['mapping'][number]>){
  map(mapping.map((c,j)=>i===j?{...c,...m}:c));warn('')
 }
 return <section className="panel stack">
  <div className="row spread"><h2>Map channels</h2><button onClick={close}>Cancel</button></div>
  <small>{t.source.kind==='lerobot'?'LeRobot ZIP':t.source.label} · {num(t.rows.length)} rows · SHA-256 {t.source.digest.slice(0,12)}</small>
  <p>{t.meta?'The recording index fixes episode boundaries and the validation split. Check the rate and axes below.':'Group clips from one recording together. Without a group column, each episode is treated as independent. Check the sample rate and axis units.'}</p>
  {t.fileSplit&&<p>Training and validation come from your file names. Check the provided split below before locking.</p>}
  <label>Sample rate (Hz)<input type="number" min={.1} max={2000} step="any" value={fps} disabled={!!t.meta} onChange={e=>rate(+e.target.value)}/></label>
  {infer&&(estimate?<div className="row"><small>Timestamps suggest {estimate} Hz. Confirm the rate against your recording settings.</small>
   {estimate!==fps&&<button onClick={()=>rate(estimate)}>Use {estimate} Hz</button>}</div>:
   <small>No rate detected. Enter the recording rate before locking the mapping.</small>)}
  {check.d&&<><p>{check.d.episodes.length} episodes · {groups.length} source groups · {check.d.states.length} state channels · {check.d.actions.length} actions</p>
   {selection&&selection.key!==key&&<p className="warn">Episode, group or split columns changed. Review the new validation groups before locking.</p>}
   {groups.length<2?<p className="warn">Review only. Training requires two independent source groups.</p>:<details>
    <summary>{fixed?'Provided split':'Select validation groups'} · {validation.size} of {groups.length} held out</summary>
    <div className="groups">{groups.map(g=><label className="check" key={g}><input type="checkbox" disabled={fixed} checked={validation.has(g)} onChange={()=>{
     if(validation.has(g))validation.delete(g);else validation.add(g)
     choose({key,groups:[...validation]})
    }}/>{g}</label>)}</div>
   </details>}</>}
  {(error||check.error)&&<p className="warn" role="alert">{error||check.error}</p>}
  {groups.length>1&&(!validation.size||validation.size===groups.length)&&<p role="alert" className="warn">Reserve at least one group for validation and leave at least one for training.</p>}
  <details className="ks-field-editor" open={showFields||!!check.error} onToggle={e=>{if(!check.error)expand(e.currentTarget.open)}}>
   <summary>Review channel mapping · {mapping.length} fields</summary>
  <div className="scroll ks-fields"><table><thead><tr><th>Source</th><th>Role</th><th>Axis name</th><th>Units</th><th>First two rows</th></tr></thead><tbody>
   {mapping.map((m,i)=><tr key={m.field}>
    <td>{m.field}</td><td data-label="Role"><select aria-label={m.field+' role'} disabled={!!t.meta||m.field===t.fileSplit} value={m.role} onChange={e=>{
     const role=e.target.value as typeof m.role
     edit(i,{role,unit:role==='time'?'s':role==='action'||role==='state'?m.unit||'native':''})
    }}>{roles.map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></td>
    <td data-label="Axis name">{['state','action'].includes(m.role)&&<input aria-label={m.field+' name'} maxLength={128} value={m.name} onChange={e=>edit(i,{name:e.target.value})}/>}</td>
    <td data-label="Units">{['state','action','time'].includes(m.role)&&<input aria-label={m.field+' units'} maxLength={40} value={m.unit} onChange={e=>edit(i,{unit:e.target.value})}/>}</td>
    <td data-label="First two rows">{t.rows.slice(0,2).map(r=>r[m.field].slice(0,25)).join(' · ')}</td>
   </tr>)}
  </tbody></table></div>
  </details>
  <button className="primary" disabled={busy||!check.d||groups.length>1&&(!validation.size||validation.size===groups.length)} onClick={async()=>{
   wait(true)
   try{apply(await attach(p,t,mapping,fps,false,held))}catch(e){warn((e as Error).message)}finally{wait(false)}
  }}>{p.snapshot?'Create version and clear decisions':'Lock mapping & split'} <Check size={15}/></button>
 </section>
}
async function fileAssets(d:Dataset|undefined,input:File[],current:Asset[],map:FileMap){
 const assets=current.slice(),files=new Map(map)
 for(const [i,file] of input.entries()){
  if(file.size>256*1024*1024||!file.size)throw Error('Use a nonempty attachment up to 256 MiB per file.')
  const hash=await digest(await file.arrayBuffer())
  if(!assets.some(a=>a.digest===hash)){
   const kind=kindOf(file)
   const id=d?guess(file.name,d.episodes):i
   assets.push({kind,id,file:file.name,name:file.name.slice(0,72),offset:0,digest:hash})
  }
  files.set(hash,file)
 }
 if(assets.length>512)throw Error('Attach up to 512 files.')
 return {assets,files}
}
async function mediaDataset(p:Project,recordings:Asset[]):Promise<Dataset>{
 const episodes=recordings.map((a,id)=>({id,task:'',label:a.file,group:String(id),state:[],action:[],times:[],split:'train' as const}))
 const source=await sha(JSON.stringify(recordings.map(a=>a.digest)))
 return {source,units:[],fps:p.profile.fps,states:[],actions:[],episodes}
}
export async function mediaProject(p:Project,input:File[],reconnect=false){
 if(!reconnect&&input.length>500)throw Error('Choose up to 500 recordings per media project.')
 const {assets,files}=await fileAssets(undefined,input,[],new Map())
 if(assets.length!==input.length)throw Error('Duplicate recordings detected. Select each recording only once and inspect the files again.')
 if(reconnect){
  // The original recordings define the episodes. Later evidence is optional
  // and can return in any order without changing those episode identities.
  const originals=p.assets.slice(0,p.split.train.length)
  let d=await mediaDataset(p,originals)
  if(await sha(JSON.stringify(d))!==p.snapshot){
   // If an original was removed from the evidence list, verify the old ordered
   // recording set against the saved snapshot without reattaching removed files.
   d=await mediaDataset(p,assets)
   if(await sha(JSON.stringify(d))!==p.snapshot)throw Error('Reconnect the original recordings in their original order, without extra evidence.')
   for(const hash of files.keys())if(!p.assets.some(a=>a.digest===hash))files.delete(hash)
  }else{
   if(assets.some(a=>!p.assets.some(saved=>saved.digest===a.digest)))throw Error('Evidence differs. Reconnect only matching files, then attach new evidence.')
   if(originals.some(a=>!files.has(a.digest)))throw Error('Select all '+originals.length+' original recordings together. Extra evidence can be added later.')
  }
  return {p,d,files,originals:[]}
 }
 const d=await mediaDataset(p,assets)
 const snapshot=await sha(JSON.stringify(d))
 const media:Project={...p,split:splitOf(d),source:{kind:'media',label:'Media review',digest:d.source},snapshot,mapping:[],assets,decisions:[]}
 return {p:media,d,files,originals:[]}
}
const accept='.mp4,.webm,.mov,.wav,.mp3,.m4a,.ogg,.pdf,.txt,.png,.jpg,.jpeg'
export function StudioData({active,setActive,version,review,robot,guard,importProject,example,config}:{
 active:Active,setActive:(a:Active)=>void,version:(a:Active)=>void,review:(id?:number)=>void,robot:()=>void,guard:(message:string,f:()=>Promise<void>)=>void,
 importProject:(f:File)=>void,example:()=>void,config:()=>string
}){
 const {p,d,files,t}=active
 const [pending,select]=useState<File[]>([]),[hf,repo]=useState(p.source.kind==='hf'?p.source.label:'')
 const [route,mode]=useState<'Files'|'Hugging Face'|'LeRobot'|'Project'>('Files')
 const [table,prepare]=useState<Table>(),[newVersion,start]=useState(false),[restore,restoreMode]=useState(false)
 const [plan,prepared]=useState<RobotArchive>()
 const [linkClips,link]=useState(false)
 const {media,tables,robot:folder}=splitFiles(pending)
 const cloud=route==='Hugging Face'||!!plan
 const reconnect=!!p.snapshot&&!newVersion
 const sourceLabel=route==='Hugging Face'?'Public dataset ID only → Kinetic on Vercel → Hugging Face':cloud?'Telemetry ZIP and metadata only → Kinetic on Vercel · 2,800,000 bytes max':'On this device · no upload'
 const choose=(list:File[])=>{select(list);prepare(undefined);prepared(undefined);link(false);if(list[0]?.name.endsWith('.kproject')||list[0]?.name.endsWith('.json')&&list.length===1)mode('Project')}
 const missing=p.assets.some(a=>!files.has(a.digest))
 const assetEdit=(idx:number,next?:Asset)=>{
  const old=p.assets[idx],ids=[next?.id,old.id]
  const assets=next?p.assets.map((a,j)=>j===idx?next:a):p.assets.filter((_,j)=>j!==idx)
  const updated=new Map(files)
  if(!next)updated.delete(old.digest)
  setActive({...active,files:updated,p:{...p,assets,decisions:p.decisions.filter(v=>!ids.includes(v.id))}})
 }
 async function connect(){
  if(route==='Project'){await importProject(pending[0]);return}
  if(!cloud){
   const zip=tables.find(f=>/\.zip$/i.test(f.name))
   if(zip&&tables.length>1)throw Error('Choose a single ZIP at a time.')
   const scanned=folder?await robotFolder(pending):zip?await robotArchive(zip):null
   if(scanned){
    prepared(scanned)
    link(reconnect&&p.assets.some(a=>a.kind==='camera'))
    return
   }
   if(route==='LeRobot')throw Error('Choose a LeRobot ZIP or folder containing meta/info.json and data. For standalone Parquet choose Files.')
  }
  if(!cloud&&!tables.length&&!media.length)throw Error('Choose a CSV, JSONL, Parquet, LeRobot ZIP, project file or supported media file.')
  if(!cloud&&!tables.length&&media.length){
   // Once the base dataset is connected, additional evidence can return separately.
   if(reconnect&&d){
    const linked=await matchEvidence(d,media)
    if(linked.size===files.size)throw Error('These files are already linked. Choose a missing attachment from the evidence library.')
    setActive({...active,files:linked});choose([]);return
   }
   if(reconnect&&p.source.kind!=='media')throw Error('Reconnect the original telemetry first. You can include the matching evidence files or reconnect them afterwards.')
   const m=await mediaProject(p,media,reconnect)
   if(reconnect)setActive(m);else version(m)
   choose([]);return
  }
  const batch=cloud?await inspect(route==='Hugging Face'?hf:plan!.file):await local(tables)
  if(!reconnect){prepare(batch);window.scrollTo(0,0);return}
  await reconnectTable(batch)
 }
 async function evidenceFiles(){
  if(!plan)return media
  const linked=linkClips?await plan.cameraFiles():[]
  return [...linked,...(folder?[]:media)]
 }
 async function matchEvidence(data:Dataset,input:File[]){
  const next=await fileAssets(data,input,p.assets,files)
  if(next.assets.length!==p.assets.length)throw Error('Evidence differs. Reconnect only matching files, then attach new evidence.')
  return next.files
 }
 async function reconnectTable(batch:Table){
  const groups=normalize(batch,p.mapping,p.profile.fps).episodes.filter(e=>p.split.validation.includes(e.id)).map(e=>e.group)
  const {data}=await attach(p,batch,p.mapping,p.profile.fps,true,groups)
  const linked=await matchEvidence(data,await evidenceFiles())
  setActive({p,d:data,t:batch,originals:tables,files:linked});choose([])
 }
 const archive=async()=>{
  const raw=[...active.originals,...files.values()]
  if(!raw.length||raw.reduce((n,f)=>n+f.size,0)>64*1024*1024)throw Error('Select original files totaling at most 64 MiB for this optional archive.')
  const entries:Record<string,Uint8Array>=Object.create(null)
  entries['project.json']=strToU8(config())
  for(const [i,f] of raw.entries())entries['original/'+i+'/'+(f.webkitRelativePath||f.name).replaceAll('..','_').replaceAll('\\','_')]=new Uint8Array(await f.arrayBuffer())
  saveAs('kinetic-originals.zip',new Blob([zipSync(entries,{level:0}).slice().buffer],{type:'application/zip'}))
 }
 return <>
  <h1>Data & evidence</h1><p className="intro">Import telemetry for training, or start with recordings for review. Attachments stay local until you choose a live action.</p>
  {p.snapshot&&<section className="panel stack">
   <div className="row spread"><h2>{d?'Connected':'Reconnect data'}</h2><span className="chip">{p.source.kind}</span></div>
   <small>{p.source.kind==='lerobot'?'Telemetry ZIP · '+p.source.label.slice(0,12):p.source.label}</small><small>Snapshot · {p.snapshot}</small>
   {d&&<p>{d.states.length?num(d.episodes.reduce((total,e)=>total+e.state.length,0))+' frames · '+d.fps+' Hz · '+d.states.length+' state channels · '+d.actions.length+' actions':'Media review only'}{p.assets.length?' · '+files.size+' of '+p.assets.length+' attachments linked':''}</p>}
   <div className="row">
    {p.source.kind==='media'?<b>{p.split.train.length} recordings</b>:<><b>{p.split.train.length} train</b><b>{p.split.validation.length} validation</b></>}
    <b>{p.decisions.length} reviewed</b>
   </div>
   {d&&!!d.states.length&&!p.profile.robot.trim()&&<p>Next, name your robot in Robot & task. You can review and train without adding cameras or API keys.</p>}
   <div className="row">
    {d?<><button className={p.profile.robot.trim()?'':'primary'} onClick={robot}>Robot & task <ArrowRight size={15}/></button>
    <button className={p.profile.robot.trim()?'primary':''} onClick={()=>review()}>Review episodes <ArrowRight size={15}/></button></>:['ur5','so101'].includes(p.source.kind)?<button onClick={example}>Reconnect example</button>:<p>Reselect the original inputs below. Decisions are unlocked only after a fingerprint match.</p>}
    {t&&<button onClick={()=>{select(active.originals);prepare({...t,mapping:p.mapping,fps:p.profile.fps});start(true)}}>Remap as new version</button>}
    <button aria-pressed={newVersion} onClick={()=>{start(!newVersion);prepare(undefined)}}>{newVersion?'Cancel new version':'New dataset version'}</button>
   </div>
  </section>}
  {!table&&(!d||newVersion||missing)&&<section className="panel stack">
   {reconnect&&!d&&p.source.kind==='media'&&route==='Files'&&<p>Select all original recordings together. You can include saved attachments now or reconnect them later.</p>}
   {reconnect&&d&&missing&&route==='Files'&&<p>Select missing attachments in any order. Kinetic checks each file against the saved fingerprint.</p>}
   <div className="row">{(['Files','Hugging Face','LeRobot','Project'] as const).map(r=><button key={r} aria-pressed={route===r} onClick={()=>{choose([]);mode(r)}}>{r}</button>)}</div>
   {route==='Hugging Face'?<label>Public LeRobot dataset ID<input value={hf} onChange={e=>repo(e.target.value)} placeholder="owner/dataset or owner/dataset@revision"/></label>:<>
    {plan?<div className="row spread"><b>{pending.length===1?pending[0].name:'Selected LeRobot dataset'}</b>
     <button onClick={()=>choose([])}>Choose different files</button>
    </div>:<div className="drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();choose([...e.dataTransfer.files])}}>
     <Upload/><h3>{route==='Project'?'Open a configuration or portable project':route==='LeRobot'?'LeRobot v2.1 or v3.0':'Drop files here'}</h3>
     <p>{route==='Project'?'project.json or .kproject':route==='LeRobot'?'Choose the original ZIP or folder with meta and data. Cameras stay on your device.':'CSV, JSONL, Parquet, LeRobot ZIP, Kinetic split, media or a folder.'}</p>
     <div className="row">
      <label className="file">Choose files<input type="file" aria-label="Import files" multiple accept={route==='Project'?'.json,.kproject':'.csv,.jsonl,.parquet,.zip,.json,.kproject,'+accept} onChange={e=>{choose([...e.currentTarget.files??[]]);e.target.value=''}}/></label>
      {route!=='Project'&&<label className="file"><FolderOpen size={16}/> Folder<input aria-label="Import folder" type="file" {...{webkitdirectory:''}} multiple onChange={e=>{choose([...e.currentTarget.files??[]]);e.target.value=''}}/></label>}
     </div>
    </div>}
    {pending.length>0&&!plan&&<div className="lines">{pending.slice(0,6).map((f,i)=><small key={i}>{f.webkitRelativePath||f.name} · {size(f.size)} · {f.name.split('.').at(-1)?.toUpperCase()}</small>)}{pending.length>6&&<small>+ {pending.length-6} more files</small>}</div>}
   </>}
   {plan&&<div className="stack ks-transfer" aria-label="LeRobot conversion preview">
    <h3>LeRobot dataset detected</h3>
    <p>Only the {plan.members.length} telemetry and metadata files below will go to Kinetic on Vercel. The original archive stays on this device.</p>
    <details><summary>Review files to send · {size(plan.file.size)}</summary>
     <div className="lines">{plan.members.map(path=><small key={path}>{path}</small>)}</div>
    </details>
    {plan.cameras>0&&<label className="check"><input type="checkbox" checked={linkClips} onChange={e=>link(e.target.checked)}/>
     Link {plan.cameras} episode videos locally ({size(plan.cameraBytes)}). This uses extra memory.</label>}
    {plan.skipped>0&&<small>{plan.skipped} other files excluded. Attach any extra evidence separately.</small>}
    <button onClick={()=>saveAs('lerobot-telemetry.zip',plan.file)}><ArrowDown size={15}/> Save telemetry ZIP</button>
   </div>}
   <p>{sourceLabel} · {cloud?'30,000 rows, 500 episodes, 32 axes per vector. Converted data returns here for training.':'32 MiB · 60,000 rows · 500 episodes · 32 axes per vector · 2 million values total.'}</p>
   {newVersion&&<p className="warn">The new version starts without previous decisions or attachments. Save to retain project history.</p>}
   <div className="row">
    <button disabled={route==='Hugging Face'?!hf.trim():!pending.length||cloud&&!tables.length} className="primary" onClick={()=>guard(cloud?'Converting telemetry':'Checking files on this device',connect)}>
     {route==='Project'?'Open project':cloud?'Send for conversion':route==='LeRobot'||folder?'Inspect files':reconnect?'Reconnect by fingerprint':'Inspect files'} <ArrowRight size={15}/></button>
    <a href="/templates/assembly.csv" download>CSV template</a><a href="/templates/assembly.jsonl" download>JSONL template</a>
   </div>
   <small>Templates contain generated fixture alignment data. For large jobs, use the <a target="_blank" rel="noreferrer" href="https://github.com/abhinav-nav/Kinetic/blob/main/studio/PROJECTS.md">private worker</a>. <a href="/cloud">Cloud fit</a> uses six epochs on Vercel.</small>
  </section>}
  {table&&<MappingPanel t={table} p={p} connected={d} close={()=>prepare(undefined)} apply={({project,data})=>guard('Linking sources',async()=>{
   const next=await fileAssets(data,await evidenceFiles(),[],new Map())
   version({d:data,t:table,p:{...project,assets:next.assets},files:next.files,originals:tables})
   choose([]);start(false)
  })}/>}
  {d&&!table&&<>
   <section className="panel stack">
    <h2>Evidence library</h2><p>Match by episode and check ambiguous names manually. Offset is the video time at the first telemetry sample, in seconds. Changing an attachment clears affected decisions. Reconnect original files after reopening.</p>
    <div className="row"><label className="file"><Upload size={15}/> Attach evidence<input type="file" accept={accept} multiple aria-label="Attach evidence" onChange={e=>{
     const input=[...e.currentTarget.files??[]];e.target.value=''
     guard('Fingerprinting attachments',async()=>{
      const next=await fileAssets(d,input,p.assets,files)
      const ids=next.assets.slice(p.assets.length).map(x=>x.id)
      setActive({...active,files:next.files,p:{...p,assets:next.assets,decisions:p.decisions.filter(v=>!ids.includes(v.id))}})
     })
    }}/></label>
    <button onClick={()=>restoreMode(!restore)}>Import decisions</button>
    {(files.size>0||active.originals.length>0)&&<button onClick={()=>guard('Packing original files',archive)}>Export with original files</button>}</div>
    <small>Multiple camera views, audio, PDF or photo procedures, text instructions. Up to 256 MiB per local attachment. Original-file ZIP includes connected files only.</small>
    {restore&&<label>Replace decisions from matching project.json<input type="file" accept=".json" onChange={e=>{
     const file=e.currentTarget.files?.[0];e.currentTarget.value=''
     if(file)guard('Validating decisions',async()=>{
      setActive({...active,p:importDecisions(p,await file.text())});restoreMode(false)
     })
    }}/></label>}
    {p.assets.map((a,i)=><div className="attachment" key={a.digest}>
     <small>{a.kind} · {a.file} · {files.has(a.digest)?'linked':'reconnect'}</small>
     <label>Episode<select aria-label={a.file+' episode'} value={a.id??''} onChange={e=>assetEdit(i,{...a,id:e.target.value===''?null:+e.target.value})}><option value="">Assign…</option>
      {d.episodes.map(ep=><option key={ep.id} value={ep.id}>{ep.label}</option>)}</select></label>
     <label>Name<input maxLength={72} value={a.name} onChange={e=>assetEdit(i,{...a,name:e.target.value})}/></label>
     {a.kind==='camera'&&<label>Offset (s)<input type="number" step=".01" value={a.offset} onChange={e=>assetEdit(i,{...a,offset:+e.target.value})}/></label>}
     <button aria-label={'Remove '+a.file} onClick={()=>assetEdit(i)}><X size={15}/></button>
    </div>)}
   </section>
   <section className="panel stack"><h2>Episodes · {d.episodes.length}</h2>
    <div className="scroll"><table><thead><tr><th>Episode</th><th>Group</th><th>Frames</th><th>Split</th><th>Review</th></tr></thead><tbody>
     {d.episodes.map(ep=><tr key={ep.id}><td><button onClick={()=>review(ep.id)}>{ep.label} <ArrowRight size={14}/></button></td><td>{ep.group}</td><td>{num(ep.times.length)}</td><td>{p.source.kind==='media'?'Review only':ep.split}</td><td>{p.decisions.find(r=>r.id===ep.id)?.action??'—'}</td></tr>)}
    </tbody></table></div>
   </section>
  </>}
 </>
}

const previews:Record<typeof steps[number],string>={
 'Recovery review':'Local camera history and motion evidence',
 Speech:'Selected note or question and episode number → Sarvam',
 Translation:'Selected correction → Sarvam',
 Procedure:'Selected document → Sarvam or local text only',
 'Evidence check':'Local checks · optional UR5 reference crops and label → Sarvam'
}
export function RobotSetup({p,draft,set,next}:{p:Project,draft?:Profile,set:(profile:Profile)=>void,next:()=>void}){
 const profile=draft??p.profile
 const edit=(fields:Partial<Profile>)=>set({...profile,...fields})
 const active=profile.steps
 function move(i:number,dir:number){
  const list=active.slice();list.splice(i+dir,0,...list.splice(i,1));edit({steps:list})
 }
 return <>
  <h1>Robot & task</h1><p className="intro">Describe this robot and choose the order of review. A preset supplies editable task fields. Verified visual rules require the original reference data.</p>
  {draft&&<div className="row spread">
   <small>Saving, exporting or leaving this step applies your profile.</small>
   <button onClick={()=>set(p.profile)}>Discard profile edits</button>
  </div>}
  <section className="panel stack">
   <div className="row"><h2>Profile</h2>{(['Custom','ur5','so101'] as const).map(k=><button key={k} onClick={()=>set({...preset(k==='Custom'?undefined:k),fps:p.profile.fps})}>{k==='ur5'?'UR5':k==='so101'?'SO-101':k}</button>)}</div>
   <div className="grid">
    <label>Robot name<input maxLength={120} value={profile.robot} onChange={e=>edit({robot:e.target.value})}/></label>
    <label>Channel space<select value={profile.space} onChange={e=>edit({space:e.target.value as Profile['space']})}>{['Joint','Cartesian','Mixed','Custom'].map(s=><option key={s}>{s}</option>)}</select></label>
    <label>Gripper convention<input value={profile.gripper} maxLength={240} onChange={e=>edit({gripper:e.target.value})}/></label>
    <label>Operator language<select value={profile.language} onChange={e=>edit({language:e.target.value as Profile['language']})}>{languages.map(l=><option key={l.code} value={l.code}>{l.name} · {l.native}</option>)}</select></label>
   </div>
   <label>Task instruction<textarea value={profile.task} maxLength={1200} onChange={e=>edit({task:e.target.value})}/></label>
   <div className="grid">
    {([['objects','Object vocabulary'],['destinations','Destinations'],['verbs','Action names'],['reasons','Hold reasons · comma separated']] as const).map(([k,name])=><label key={k}>{name}<input maxLength={240} value={profile[k]} onChange={e=>edit({[k]:e.target.value})}/></label>)}
   </div>
   <label>Evidence requirements<textarea value={profile.evidence} maxLength={1200} onChange={e=>edit({evidence:e.target.value})}/></label>
   <small>{p.mapping.length?p.profile.fps+' Hz · edit sample rate, units and axis names by remapping a new dataset version in Data.':'Set the sample rate when importing telemetry.'}</small>
   {!!p.mapping.length&&<details><summary>Mapped channels</summary><p>{p.mapping.filter(m=>['action','state'].includes(m.role)).map(m=>m.role+' · '+m.name+' ('+m.unit+')').join(', ')}</p></details>}
  </section>
  <section className="panel stack"><h2>Review sequence</h2><p>Import checks come first. Human approval always precedes applying an edit. Reordering changes the workspace layout. Every live action requires a click.</p>
   {[...active,...steps.filter(k=>!active.includes(k))].map((s,i)=><div className="row spread step" key={s}>
    <div><label className="check"><input type="checkbox" checked={active.includes(s)} onChange={()=>edit({steps:active.includes(s)?active.filter(a=>a!==s):[...active,s]})}/>{s}</label>
     <small>{previews[s]}</small></div>
    {i<active.length&&<div className="row"><button disabled={!i} aria-label={'Move '+s+' up'} onClick={()=>move(i,-1)}><ArrowUp size={15}/></button><button disabled={i===active.length-1} aria-label={'Move '+s+' down'} onClick={()=>move(i,1)}><ArrowDown size={15}/></button></div>}
   </div>)}
  </section>
  <section className="panel stack">
   {draft&&p.decisions.length>0&&<p className="warn">Changing the profile will clear {p.decisions.length} decisions. Saved runs retain their original settings.</p>}
   <button className="primary" disabled={!profile.robot.trim()} onClick={next}>Apply profile & continue <ArrowRight size={15}/></button>
  </section>
 </>
}
