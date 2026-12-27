import {useEffect,useRef,useState} from 'react'
import {Check,Download,FolderPlus} from 'lucide-react'
import {counts,reviewWork} from './reviewQueue.ts'
import {listProjects,loadProject,projectBytes,projectError,projectLink,saveProject,type ProjectCard} from './projects.ts'
import {inspectBackup,projectBackup,type Backup} from './projectBackup.ts'
import {sizeText} from './ProjectSave.tsx'

export type Transfer={card:ProjectCard}|{file:File}
const stale='The saved project changed in another tab. Close this window and back up the latest version.'
async function preview(request:Transfer):Promise<Backup>{
 if('file' in request)return inspectBackup(request.file)
 const card=request.card
 const data=await loadProject(card.id)
 if(!data.project||data.project.version!==card.version)throw Error(stale)
 return {data,name:data.project.name,labels:data.project.labels}
}
function BackupDetails({backup}: {backup:Backup}){
 const {data,name}=backup,field=data.field
 const clips=field?.files&&field.pack.episodes.reduce((n,e)=>n+e.cameras.length,0)
 const work=counts(reviewWork(data,!!field?.annotations))
 const rows=data.report.frameCount.toLocaleString('en-US')
 return <div className="kp-inventory">
  <h3>{name}</h3>
  <p>{field?.pack.name??'Action log'} · {rows} rows</p>
  <dl>
   <div><dt>Review</dt><dd>{work.finished} of {data.report.episodeCount} complete</dd></div>
   <div><dt>Return to</dt><dd>Episode {data.report.episodes[data.episode].episodeIndex}</dd></div>
   {field?.annotations&&<div><dt>Sarvam labels</dt><dd>{work.kept} confirmed{work.flagged>0&&<> · {work.flagged} flagged</>}</dd></div>}
   <div><dt>Source</dt><dd>{field?.key?'Linked reference':(clips?clips+' clips':'Log')+' · '+sizeText(projectBytes(data))}</dd></div>
  </dl>
 </div>
}

export function ProjectTransfer({request,close}:{request:Transfer,close:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null)
 const [backup,set]=useState<Backup>(),[error,fail]=useState(''),[name,edit]=useState('')
 const [busy,work]=useState(false),[saved,finish]=useState('')
 const active=useRef(false)
 const restore='file' in request
 useEffect(()=>{
  let live=true
  const element=dialog.current!
  element.showModal()
  void preview(request).then(value=>{
   if(live){
    set(value)
    edit(value.name.slice(0,69)+' (restored)')
   }
  }).catch(e=>{if(live)fail(projectError(e))})
  return ()=>{live=false;element.close()}
 },[request])
 async function submit(){
  if(!backup||active.current||saved)return
  active.current=true;work(true);fail('')
  try{
   if('file' in request){
    const created=await saveProject(backup.data,backup.labels,name)
    location.assign(projectLink(created.id))
    return
   }
   const zip=await projectBackup(backup)
   const current=(await listProjects()).find(c=>c.id===request.card.id)
   if(!current||current.version!==request.card.version)throw Error(stale)
   const url=URL.createObjectURL(zip)
   const a=document.createElement('a')
   a.href=url
   a.download='kinetic-project-'+new Date().toISOString().slice(0,10)+'.zip'
   a.click()
   setTimeout(()=>URL.revokeObjectURL(url),30000)
   finish(sizeText(zip.size))
  }catch(e){fail(projectError(e))}
  active.current=false;work(false)
 }
 return <dialog ref={dialog} className="kp-dialog kp-transfer" aria-labelledby="kp-transfer-title"
  onCancel={e=>{e.preventDefault();if(!busy)close()}}>
  <form onSubmit={e=>{e.preventDefault();void submit()}}>
   <h2 id="kp-transfer-title">{restore?'Restore backup':'Back up project'}</h2>
   {!backup&&!error&&<p role="status">Checking recordings and review…</p>}
   {backup&&<>
    <BackupDetails backup={backup}/>
    {backup.data.field?.key&&<p>This backup requires the same reference dataset and label run in Kinetic. It links to the recordings.</p>}
    {restore?<><p className="kp-ok" role="status"><Check/> Verified files and review</p>
      <label>New project name<input value={name} onChange={e=>edit(e.target.value)} required maxLength={80}/></label>
      <p>Only restore files you trust. This creates a separate project in this browser.</p>
    </>:saved?<p className="kp-ok" role="status"><Check/> Download requested · {saved}</p>:
     <p>The unencrypted ZIP includes decisions, flags and notes{backup.data.field?.files?', the manifest, camera clips'+(backup.data.field.annotations?' and label file':''):backup.data.file?' and the original log':''}. Keep it private. Use Restore backup in Projects to open it elsewhere.</p>}
   </>}
   {error&&<p role="alert">{error}</p>}
   <div className="kp-actions">
    <button type="button" disabled={busy} onClick={close}>{saved?'Done':error&&!backup?'Close':'Cancel'}</button>
    {backup&&!saved&&<button type="submit" disabled={busy||restore&&!name.trim()}>
     {restore?<FolderPlus/>:<Download/>}
     {busy?restore?'Saving…':'Preparing…':restore?'Save and open':'Download backup'}
    </button>}
   </div>
  </form>
 </dialog>
}
