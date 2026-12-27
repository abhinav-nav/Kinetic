import {useEffect,useRef,useState} from 'react'
import {Archive,Check,Save,TriangleAlert} from 'lucide-react'
import type {Dataset} from './desk.ts'
import {projectBytes,projectError,projectLimit,saveProject,type ProjectHandle} from './projects.ts'
import './projects.css'

export function sizeText(bytes:number){
 return bytes<1048576?Math.ceil(bytes/1024).toLocaleString('en-US')+' KiB':(bytes/1048576).toFixed(1)+' MiB'
}

type Props={data:Dataset,labels:boolean,disabled:boolean,complete:(handle:ProjectHandle)=>void}
export function ProjectSave({data,labels,disabled,complete}:Props){
 const dialog=useRef<HTMLDialogElement>(null)
 const active=useRef(false)
 const [saving,working]=useState(false)
 const [error,fail]=useState(''),[editing,show]=useState(false)
 const [name,edit]=useState('')
 const project=data.project
 const changed=!!project&&(project.saved!==data.checks||project.labels!==labels||project.episode!==data.episode)
 const size=projectBytes(data),large=size>projectLimit
 function open(){
  const from=data.pendingLabels?.from
  edit(project?project.name.slice(0,73)+' (copy)':from?from.slice(0,71)+' · labels':data.name.slice(0,80))
  show(true);dialog.current?.showModal()
 }
 async function persist(title?:string){
  if(active.current)return
  active.current=true;working(true);fail('')
  try{
   complete(await saveProject(data,labels,title))
   dialog.current?.close()
  }catch(e){fail(projectError(e))}
  finally{active.current=false;working(false)}
 }
 useEffect(()=>{
  if(!changed||saving||error||disabled||editing)return
  const handle=window.setTimeout(()=>void persist(),280)
  return ()=>clearTimeout(handle)
 },[changed,saving,error,data.checks,data.episode,labels,disabled,project,editing])
 return <>
  {!project?<button disabled={disabled||saving} onClick={open}><Save/>Save project</button>:
   <button className="kp-save-status" disabled={disabled||saving} onClick={open} title={error||'Save a separate copy'} aria-label="Save a copy">
    {error?<TriangleAlert/>:saving||changed?<Archive/>:<Check/>}
    <span role="status">{error?'Unsaved':saving||changed?'Saving…':'Saved'}</span>
   </button>}
  {error&&!editing&&<div className="kp-error" role="alert">{error} <button onClick={open}>Save a copy</button></div>}
  <dialog className="kp-dialog" ref={dialog} aria-labelledby="kp-save-title" onClose={()=>show(false)} onCancel={e=>{if(saving)e.preventDefault()}}>
   <form onSubmit={e=>{e.preventDefault();if(!large&&name.trim())void persist(name)}}>
    <h2 id="kp-save-title">{project?'Save a copy':'Save project'}</h2>
    <p>{size?'Kinetic will copy '+sizeText(size)+' of recording data into this browser.':'Kinetic will keep a reference to this dataset in this browser.'} Notes and decisions will save automatically.</p>
    <label>Project name<input value={name} onChange={e=>edit(e.target.value)} maxLength={80} autoFocus required/></label>
    <p>Anyone using this browser profile can open the project. Clearing site data removes it. Use Back up in Projects to keep a separate file.</p>
    {large?<p role="alert">This folder exceeds the 256 MiB local copy limit. Export your review and keep the recordings.</p>:error&&<p role="alert">{error}</p>}
    <div className="kp-actions">
     <button type="button" disabled={saving} onClick={()=>dialog.current?.close()}>Cancel</button>
     <button type="submit" disabled={!name.trim()||large||saving}>{saving?'Saving…':'Save in this browser'}</button>
    </div>
   </form>
  </dialog>
 </>
}
