import {useEffect,useRef,useState} from 'react'
import {Flag,X} from 'lucide-react'
import type {Field} from './field.ts'
import type {Label} from './semantic.ts'
import {EvidenceFrame} from './LabelPanel.tsx'
import {flagReasons,makeFlag,challengesGrip,type RecoveryLink,type previewFlags,type FlagReason,type LabelFlag} from './labelFlags.ts'

function RecoveryImpact({link,paused}:{link:RecoveryLink,paused:boolean}){
 return <p className="ml-impact">
  <strong>Recovery {link.episode} · {paused?'On hold':'Hold lifted'}</strong>
  {paused?'This recovery relies on the earlier grip. Semantic splits will omit it, including drafts. ':'The earlier grip will no longer block this recovery. '}
  {link.confirmed?(paused?'Its confirmation stays saved.':'Its saved confirmation will apply again.'):'It still needs its own confirmation.'}
 </p>
}
export function FlagEditor({field,label,flag,frame,camera,dependent,stop,save}:{
 field:Field,label:Label,flag?:LabelFlag,dependent?:RecoveryLink,frame:number,camera:number,stop:()=>void,save:(flag?:LabelFlag)=>void
}){
 const dialog=useRef<HTMLDialogElement>(null)
 const [reason,setReason]=useState<FlagReason|''>('')
 const [comment,setComment]=useState(''),[suggestion,setSuggestion]=useState('')
 const [error,fail]=useState(''),[clearing,clear]=useState(false)
 const [pin,setPin]=useState<{frame:number,camera:number}>()
 const index=field.pack.episodes.findIndex(e=>e.id===label.episode)
 const clip=field.pack.episodes[index]
 function edit(){
  stop()
  setPin({frame:flag?.frame??frame,camera:flag?.camera??camera})
  setReason(flag?.reason??'');setSuggestion(flag?.suggestion??'');setComment(flag?.comment??'')
  clear(false);fail('')
  dialog.current?.showModal()
 }
 function finish(value?:LabelFlag){
  dialog.current?.close()
  save(value)
 }
 function submit(){
  if(!pin||!reason)return
  try{finish(makeFlag(field,index,{...pin,reason,comment,suggestion}))}
  catch(e){fail(e instanceof Error?e.message:'Check this flag before saving.')}
 }
 return <>
  <button onClick={edit}><Flag/>{flag?'Edit flag':'Flag label'}</button>
  <dialog className="ml-flag-editor" aria-label="Review flag" ref={dialog} onClose={()=>setPin(undefined)}>
   <div className="ml-flag-head">
    <h2>{clearing?'Reopen this label?':flag?'Edit flag':'Flag label'}</h2>
    <button aria-label="Close flag" onClick={()=>dialog.current?.close()}><X/></button>
   </div>
   {pin&&<div className="ml-flag-evidence">
    <EvidenceFrame key={pin.camera+'-'+pin.frame} field={field} file={clip.cameras[pin.camera].file} frame={pin.frame}/>
    <div>
     <strong>Episode {label.episode} · {field.pack.cameras[pin.camera]} · F{pin.frame}</strong>
     <p>{label.proposed.instruction||'No instruction proposed'}</p>
     {!clearing&&(pin.frame!==frame||pin.camera!==camera)&&<button onClick={()=>setPin({frame,camera})}>Use {field.pack.cameras[camera]} F{frame}</button>}
    </div>
   </div>}
   {clearing?<><p>This removes your flag and suggestion. The original label returns to review. If eligible, it can appear in a draft. It still needs confirmation for a reviewed split.</p>
    {dependent&&flag&&challengesGrip(flag.reason)&&<RecoveryImpact link={dependent} paused={false}/>}
    <div className="dk-decide"><button onClick={()=>clear(false)}>Keep flag</button><button onClick={()=>finish()}>Remove and reopen</button></div></>:
    <form onSubmit={e=>{e.preventDefault();submit()}} onChange={()=>fail('')}>
     <label>Reason
      <select required value={reason} onChange={e=>setReason(e.target.value as FlagReason)}>
       <option value="">Choose a reason</option>
       {Object.entries(flagReasons).map(([k,v])=><option value={k} key={k}>{v}</option>)}
      </select>
     </label>
     {dependent&&reason&&(challengesGrip(reason)||flag&&challengesGrip(flag.reason))&&<RecoveryImpact link={dependent} paused={challengesGrip(reason)}/>}
     <label>What does this frame show?
      <textarea maxLength={600} rows={2} required={reason==='other'} placeholder={reason==='other'?'Describe the issue':'Optional evidence for the next reviewer'} value={comment} onChange={e=>setComment(e.target.value)}/>
     </label>
     <label>Suggested instruction
      <textarea maxLength={410} rows={2} placeholder="Optional correction for review" value={suggestion} onChange={e=>setSuggestion(e.target.value)}/>
     </label>
     <p>Saving removes any prior decision and blocks this episode from all splits, including drafts. The suggestion stays separate from training labels.</p>
     {error&&<p className="ml-flag" role="alert">{error}</p>}
     <div className="dk-decide">
      {flag?<button type="button" onClick={()=>clear(true)}>Clear flag</button>:<button type="button" onClick={()=>dialog.current?.close()}>Cancel</button>}
      <button type="submit" disabled={!reason}><Flag/>{flag?'Save changes':'Save flag'}</button>
     </div>
    </form>}
  </dialog>
 </>
}

export function FlagPreview({preview,cancel,apply}:{
 preview:ReturnType<typeof previewFlags>,cancel:()=>void,apply:()=>void
}){
 const ref=useRef<HTMLDialogElement>(null)
 useEffect(()=>{ref.current?.showModal()},[])
 const {changes,affected,paused,released}=preview
 return <dialog className="ml-flag-editor" ref={ref} aria-label="Import label flags" onCancel={cancel}>
  <div className="ml-flag-head"><h2>Import label flags</h2><button aria-label="Close preview" onClick={cancel}><X/></button></div>
  <p>Each listed episode will be blocked from all splits. Your notes and other review decisions stay saved.</p>
  {paused.map(link=><RecoveryImpact key={link.episode} link={link} paused/>)}
  {released.map(link=><RecoveryImpact key={link.episode} link={link} paused={false}/>)}
  {affected>0&&<p className="ml-flag">{affected===1?'One prior decision will be replaced.':affected+' prior decisions will be replaced.'} Cancel and export your current review first if you need a copy.</p>}
  <div className="ml-import-rows">{changes.map(({flag,prior})=><details key={flag.episode}>
   <summary>Episode {flag.episode} · {flag.view} F{flag.frame} · {prior}</summary>
   <strong>{flagReasons[flag.reason]}</strong>
   {flag.comment&&<p>{flag.comment}</p>}
   {flag.suggestion&&<p>Suggested wording · {flag.suggestion}</p>}
  </details>)}</div>
  <div className="dk-decide"><button onClick={cancel}>Cancel</button>
   <button onClick={apply}>Import {changes.length} {changes.length===1?'flag':'flags'}</button>
  </div>
 </dialog>
}
