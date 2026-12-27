import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowUpRight,ChevronRight,Copy,Download} from 'lucide-react'
import {download} from './archive.ts'
import {type Dataset,fromField} from './desk.ts'
import {collections,loadField,type Key} from './field.ts'
import {filteredCopy,type Exposure,type Overlap,type Result,type Scope} from './overlap.ts'
import {listProjects,loadProject,projectError,projectLink,recheck,saveProject,type ProjectCard} from './projects.ts'
import type {Visit} from './SplitReviews.tsx'
import {labelPin} from './reviewQueue.ts'
import './projectOverlap.css'

const fmt=(n:number)=>n.toLocaleString('en-US')
const refs=Object.keys(collections) as Key[]
const labels={both:'Motion + video',camera:'Video only',motion:'Motion only',linked:'Linked recording'}
type Guard=Pick<ProjectCard,'id'|'version'>
type Compared={key:string,result:Result,guard?:Guard}
type Props={data:Dataset,scope:Scope,choice:string,choose:(id:string)=>void,draft:boolean,
 preview:(value:boolean)=>void,open:(visit:Omit<Visit,'back'>)=>void,back:()=>void}

// Never send the worker the Blob store, project name or raw camera bytes.
function source(data:Dataset):Dataset{
 const {pack,manifestHash,pinnedSha256,annotations}=data.field!
 return {field:{pack:{...pack,csv:''},manifestHash,pinnedSha256,annotations},
  name:'',episode:0,report:data.report,checks:data.checks}
}

async function loadOther(choice:string){
 const key=refs.find(k=>'reference:'+k===choice)
 if(key)return fromField(await loadField(key))
 return loadProject(choice,undefined,{comparison:true})
}

function CopySelection({data,report,guards}:{data:Dataset,report:Overlap,guards:Guard[]}){
 const [title,edit]=useState((data.project?.name??data.name).slice(0,64)+' · Filtered')
 const [saved,finish]=useState(''),[busy,saving]=useState(false),[error,fail]=useState('')
 const {remainingTrain,remainingValidation}=report.summary
 const locked=useRef(false)
 if(!report.matches.length)return null
 if(!remainingTrain&&!remainingValidation)return <p className="po-advice">
  All selected rows belong to matching recordings. Keep these projects separate or use one source.
 </p>
 if(saved)return <div className="po-copy" role="status"><b>Separate project saved</b>
  <p>The two original reviews are unchanged. Check the new selection before exporting.</p>
  <a href={projectLink(saved)} target="_blank" rel="noopener noreferrer">Open filtered project <ArrowUpRight/></a></div>
 return <details className="po-copy">
  <summary>Set aside matching recordings</summary>
  <p>A separate project will keep <b>{fmt(remainingTrain)} train</b> and <b>{fmt(remainingValidation)} validation rows</b> under these settings.
    {!remainingTrain||!remainingValidation?' One partition will be empty.':''}</p>
  <p>The copy saves all clips in this browser. It excludes {report.excluded.length} episodes from export, including related cuts and same-partition matches. Flags and notes stay intact. Both originals stay unchanged.</p>
  <form onSubmit={async e=>{
   e.preventDefault()
   if(locked.current||!title.trim())return
   locked.current=true;saving(true);fail('')
   try{
    const next=filteredCopy(data,report)
    const saved=await saveProject(next,report.here.scope.semantic,title.trim(),guards)
    finish(saved.id)
   }catch(e){fail(projectError(e))}
   finally{locked.current=false;saving(false)}
  }}>
   <label>New project name<input disabled={busy} required maxLength={80} value={title} onChange={e=>edit(e.target.value)}/></label>
   {error&&<p role="alert">{error}</p>}
   <button disabled={busy||!title.trim()} type="submit"><Copy/>{busy?'Saving…':'Save filtered copy'}</button>
  </form>
 </details>
}

function Findings({report,guards,data,open,save}:{report:Overlap,guards:Guard[],save:()=>void}&Pick<Props,'data'|'open'>){
 const [limit,more]=useState(8)
 const {here,there,summary:s,matches}=report
 const empty=!here.rows||!there.rows
 const combined=s.affectedRows-s.crossRows
 const warn=s.crossRows>0
 function inspect(row:Exposure){
  const n=data.field!.pack.episodes.findIndex(c=>c.id===row.episode)
  const pin=here.scope.semantic?labelPin(data,n):undefined
  const usePin=pin&&pin.frame>=row.first&&pin.frame<row.endExclusive
  open({target:{n,episode:row.episode,camera:usePin?pin.camera:row.camera,frame:usePin?pin.frame:row.frame,split:row.partition},
   overlap:{episode:row.otherEpisode,split:row.otherPartition,semantic:here.scope.semantic}})
 }
 return <>
  <table>
   <thead><tr><th>Rows</th><th>This split</th><th>Other split</th></tr></thead>
   <tbody>{(['train','validation'] as const).map(k=><tr key={k}>
    <th>{k==='train'?'Train':'Validation'}</th><td>{fmt(here[k])}</td><td>{fmt(there[k])}</td>
   </tr>)}</tbody>
  </table>
  <p>{here.scope.semantic?'Training labels':'Original tasks'}{here.scope.semantic!==there.scope.semantic?' here · Original tasks in the other project':''} · {here.scope.trim?'Trimmed':'Full length'}
   {here.scope.pending?' · Draft preview':' · Reviewed only'}</p>
  <div role="status" data-risk={warn?'cross':s.affectedRows?'same':'none'} className="po-result">
   <h3>{empty?'No rows to compare':warn?'Train and validation overlap':s.affectedRows?'Repeated recordings':'No exact matches found'}</h3>
   {empty?<p>{!here.rows&&!there.rows?'Neither split has':!here.rows?'This split has':'The other split has'} eligible rows. {here.scope.pending?'Review the decisions and data holds.':'Preview unreviewed episodes or review more recordings.'}</p>:
    matches.length?<><p>{warn?'Keep these splits separate. '+fmt(s.crossRows)+' rows here belong to recordings also found on the opposite side.':'These recordings would appear twice on the same side.'}</p>
     <dl>
      <div><dt>At risk across partitions</dt><dd>{fmt(s.crossRows)} rows</dd></div>
      <div><dt>Same partition only</dt><dd>{fmt(combined)} rows</dd></div>
      <div><dt>Exact motion in both splits</dt><dd>{fmt(s.repeatRows)} rows</dd></div>
     </dl>
     <p>{fmt(s.crossRepeatRows)} exact motion rows cross partitions. Counts cover this project once per row.</p></>:
     <p>No shared full motion trace or camera checksum in the selected recording groups. Similar takes and partial copies can go undetected.</p>}
  </div>
  {!!matches.length&&<>
   <div className="po-sub"><b>{s.groups} matching {s.groups===1?'recording':'recordings'}</b><span>Inspect this split</span></div>
   <div className="po-list">
    {matches.slice(0,limit).map(row=><button key={row.episode} onClick={()=>inspect(row)} aria-label={'Inspect overlap in episode '+row.episode}>
     <div><b>Ep {row.episode} · {row.partition}</b> <span>↔ Ep {row.otherEpisode} · {row.otherPartition}</span>
      <span>{labels[row.match]}{row.match==='linked'?' via '+row.evidence.here+' ↔ '+row.evidence.there:''} · {fmt(row.rows)} rows</span></div>
     <strong data-cross={row.cross}>{row.cross?'Cross':'Same'}</strong><ChevronRight/>
    </button>)}
   </div>
   {limit<matches.length&&<button onClick={()=>more(limit+16)}>Show more · {matches.length-limit} left</button>}
   <CopySelection {...{data,guards,report}}/>
  </>}
  <details className="po-info"><summary>How matches are counted</summary>
   <p>One shared camera checksum or one identical episode trace links two recording groups. Source names and episode numbers alone never connect them. Even an omitted cut can identify a related take.</p>
   <p>Exact motion compares all frames, times, action and state values by channel name at the same sample rate. Only common retained frames count. A video match alone adds no exact motion rows. Camera checksums come from the loaded manifests.</p>
   <p>At risk includes selected siblings. Opposite partitions take priority. Each line shows one example. Repeated signals or footage can come from different physical runs. The JSON includes episode IDs, hashes, intervals and counts without images, notes or task text.</p>
  </details>
  <button className="po-report" onClick={save}><Download/>Download overlap JSON</button>
 </>
}

export function ProjectOverlap({data,scope,choice,choose,draft,preview,back,open}:Props){
 const [cards,list]=useState<ProjectCard[]>([])
 const [unavailable,warn]=useState(false)
 const [version,reload]=useState(0)
 const [done,show]=useState<Compared>()
 const [error,fail]=useState('')
 const {semantic,trim}=scope
 const checked=done?.key===choice?done:undefined
 useEffect(()=>{
  let alive=true
  void listProjects().then(all=>{if(alive){list(all.filter(c=>c.id!==data.project?.id&&c.recorded!==false));warn(false)}},
   ()=>{if(alive)warn(true)})
  return ()=>{alive=false}
 },[data.project?.id,version])
 useEffect(()=>{
  let active=true,worker:Worker|undefined
  show(undefined);fail('')
  if(!choice)return
  function stop(){worker?.terminate();worker=undefined}
  function reject(message:string){stop();if(active)fail(message)}
  async function compare(){
   const other=await loadOther(choice)
   if(!active)return
   const guard=other.project?{id:other.project.id,version:other.project.version}:undefined
   worker=new Worker(new URL('./overlapWorker.ts',import.meta.url),{type:'module'})
   worker.onerror=e=>{e.preventDefault();reject('Could not start the local comparison. Reopen Kinetic and try again.')}
   worker.onmessageerror=()=>reject('Could not read the comparison. Try again.')
   worker.onmessage=({data:message})=>{
    stop()
    if(!active)return
    if(!message.result){reject(message.error||'The comparison failed.');return}
    show({key:choice,result:message.result,guard})
   }
   worker.postMessage({left:source(data),right:source(other),scope:{semantic,trim}})
  }
  void compare().catch(e=>reject(projectError(e)))
  return ()=>{active=false;stop()}
 },[choice,version,data.checks,data.field,data.report,semantic,trim])
 const guards:Guard[]=[...(data.project?[{id:data.project.id,version:data.project.version}]:[]),...(checked?.guard?[checked.guard]:[])]
 const report=draft?checked?.result.draft:checked?.result.reviewed
 async function current(){
  if(!guards.length)return true
  const all=await listProjects()
  return guards.every(g=>all.some(c=>c.id===g.id&&c.version===g.version))
 }
 useEffect(()=>{
  if(!checked||!guards.length)return
  let alive=true
  function check(){void current().then(ok=>{if(alive&&!ok)fail(recheck)},()=>{if(alive)fail('Could not recheck the saved projects.')})}
  check()
  window.addEventListener('focus',check)
  return ()=>{alive=false;window.removeEventListener('focus',check)}
 },[checked,data.project?.version])
 async function save(){
  if(!report)return
  try{
   if(!await current()){fail(recheck);return}
   download('kinetic-project-overlap.json',JSON.stringify(report,null,2))
  }catch(e){fail(projectError(e))}
 }
 return <section className="po-panel" aria-label="Project overlap">
  <div className="po-head"><h3>Project overlap</h3><button onClick={back}><ArrowLeft/>Export settings</button></div>
  <p>Before combining projects, check whether a training recording also appears in validation. This comparison leaves both reviews unchanged.</p>
  <label>Compare with
   <select aria-label="Compare with" value={choice} onChange={e=>choose(e.target.value)}>
    <option value="">Choose a project or reference</option>
    {cards.length>0&&<optgroup label="Saved in this browser">{cards.map(c=><option key={c.id} value={c.id}>{c.name} · {c.episodes} episodes</option>)}</optgroup>}
    <optgroup label="Reference datasets">{refs.map(k=><option key={k} value={'reference:'+k}>{collections[k].name}</option>)}</optgroup>
   </select>
  </label>
  {unavailable&&<p>Browser storage unavailable. Reference datasets are still available.</p>}
  <label className="po-toggle"><input type="checkbox" checked={draft} onChange={e=>preview(e.target.checked)}/>
   <span>Preview unreviewed episodes in both splits<small>Export settings stay unchanged.</small></span>
  </label>
  {error?<><p role="alert">{error}</p><button onClick={()=>reload(version+1)}>Run again</button></>:
   choice&&!report?<p role="status">Checking recordings and source groups…</p>:report?<Findings key={choice+draft} {...{report,guards,data,open,save}}/>:
   <p className="po-tip">Choose another recording project from this browser or one of the three reference datasets. No files are uploaded.</p>}
 </section>
}
