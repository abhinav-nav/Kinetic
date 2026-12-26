import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowRight,Check,ChevronRight,Download,X} from 'lucide-react'
import {issueRow,reviewFile,type Dataset,type Review} from './desk.ts'
import {download} from './archive.ts'
import {flagReasons} from './labelFlags.ts'
import {labelPin} from './reviewQueue.ts'
import {EpisodeProof} from './EpisodeFinder.tsx'
import {compareReviews,previewMerge,selected,type DifferenceRow,type PickReview,type Selections} from './reviewMerge.ts'
import './compareReviews.css'

const count=(n:number)=>n.toLocaleString('en-US')
const episode=(n:number)=>'Episode '+String(n).padStart(2,'0')
const title=(r:Review)=>r.accepted?'Confirmed label':r.flag?'Flagged':r.decision==='keep'?'Kept motion':r.decision==='exclude'?'Excluded':'Pending'
const sides=['current','file'] as const
const names={current:'Current',file:'File'}
function Decision({review}:{review:Review}){
 const flag=review.flag
 return <>
  <b>{title(review)}</b>
  {flag&&<>
   <span>{flagReasons[flag.reason]} · {flag.view} F{flag.frame}</span>
   {flag.comment&&<span>{flag.comment}</span>}
   {flag.suggestion&&<span>Suggestion · {flag.suggestion}</span>}
  </>}
 </>
}

function Difference({data,row,pick,choose}:{data:Dataset,row:DifferenceRow,pick?:PickReview,choose:(p:PickReview)=>void}){
 const {id,n,current,file}=row,choice=selected(row,pick)
 const [local,view]=useState(false)
 const field=data.field,label=field?.annotations?.labels[n],ep=data.report.episodes[n]
 const a=current.flag,b=file.flag
 const different=a&&b&&(a.frame!==b.frame||a.camera!==b.camera)
 const pin=(local?a:b)??a??labelPin(data,n)
 const issue=ep.issues[0],position=pin?.frame??issueRow(ep,issue)
 const frame=pin?.frame??ep.samples[position].frame
 return <>
  <div className="cm-title">
   <h3>{episode(id)}</h3>
   <span>{count(ep.frameCount)} rows</span>
   {choice.pending&&<strong>Choose below</strong>}
  </div>
  <div className={'cm-evidence'+(field?' cm-camera':'')}>
   <EpisodeProof data={data} semantic={!!label} entry={{n,pin,position,frame}}/>
   <div className="cm-caption">
    {label?.proposed.instruction||field?.pack.episodes[n].task||issue?.message||'No motion issues detected'}
    {different&&<div className="cm-pins">
     <button aria-pressed={local} onClick={()=>view(true)}>Current F{a.frame}</button>
     <button aria-pressed={!local} onClick={()=>view(false)}>File F{b.frame}</button>
    </div>}
   </div>
  </div>
  {row.decision?<section aria-label="Decision">
   <h4>{row.decision==='conflict'?'Choose a decision':'Decision'}</h4>
   <div className="cm-pair">{sides.map(side=><button key={side} aria-label={'Use '+side+' decision'} aria-pressed={choice.decision===side} onClick={()=>choose({decision:side})}>
    <small>{names[side]}{choice.decision===side&&<Check/>}</small><Decision review={row[side]}/>
   </button>)}</div>
  </section>:<div className="cm-retained">Current decision stays · <Decision review={current}/></div>}
  {row.note?<section aria-label="Notes">
   <h4>{row.note==='conflict'?'Choose a note':'Note'}
    {row.both&&<button aria-pressed={choice.note==='both'} onClick={()=>choose({note:'both'})}>
     {choice.note==='both'&&<Check/>}Use both notes</button>}
   </h4>
   <div className="cm-pair">{sides.map(side=><button key={side} aria-label={'Use '+side+' note'} aria-pressed={choice.note===side||choice.note==='both'} onClick={()=>choose({note:side})}>
    <small>{names[side]}{(choice.note===side||choice.note==='both')&&<Check/>}</small>
    <span>{row[side].note?.trim()||'No note'}</span>
   </button>)}</div>
   {row.note==='conflict'&&!row.both&&<p>The combined notes exceed 600 characters. Choose one to keep.</p>}
  </section>:current.note?.trim()&&<p>Note stays · {current.note}</p>}
 </>
}

export function CompareReviews({data,incoming,name,cancel,apply,restore}:{
 data:Dataset,incoming:Dataset,name:string,cancel:()=>void,apply:(next:Dataset,changed:number)=>void,restore:()=>void
}){
 const dialog=useRef<HTMLDialogElement>(null)
 const comparison=useMemo(()=>compareReviews(data,incoming),[data,incoming])
 const {rows,semantic,conflicts,unchanged}=comparison
 const [index,select]=useState(0),[choices,set]=useState<Selections>({})
 const {before,after,holds,unresolved,changes,next}=useMemo(()=>previewMerge(comparison,choices),[comparison,choices])
 const row=rows[index]
 const active=useRef<HTMLButtonElement>(null)
 const remaining=unresolved.length
 function state(r:DifferenceRow){
  const status=selected(r,choices[r.id])
  return status.pending?'Conflict':!status.changed?'Unchanged':r.conflict?'Resolved':r.decision?title(r.file):'New note'
 }
 useEffect(()=>{
  const el=dialog.current!
  el.showModal()
  return ()=>el.close()
 },[])
 useEffect(()=>{active.current?.scrollIntoView({block:'nearest'})},[index])
 const target=unresolved.find(id=>id!==row?.id)
 return <dialog ref={dialog} aria-labelledby="cm-title" className="cm-modal" onCancel={cancel}>
  <div className="cm-shell">
   <div className="cm-top">
    <div><h2 id="cm-title">Compare reviews</h2>
     <p><span title={name}>{name}</span><b>{conflicts} {conflicts===1?'conflict':'conflicts'} · {rows.length-conflicts} new{unchanged?' · '+unchanged+' unchanged':''}</b></p>
    </div>
    <button title="Download current review" aria-label="Download current review" onClick={()=>
     download('kinetic-before-merge.json',JSON.stringify(reviewFile(data),null,2))}><Download/></button>
    <button aria-label="Close comparison" onClick={cancel}><X/></button>
   </div>
   {!!row&&<div className="cm-notice">Only import reviews you trust. {semantic?'File confirmations can enter training. ':''}Merging keeps your work where the file is pending.</div>}
   {row?<div className="cm-body">
    <div className="cm-index">
     {rows.map((r,i)=><button ref={index===i?active:undefined} key={r.id}
      aria-label={'Compare '+episode(r.id)} aria-pressed={index===i} onClick={()=>select(i)}>
      <b>{episode(r.id)}</b><span data-pending={selected(r,choices[r.id]).pending}>{state(r)}</span><ChevronRight/>
     </button>)}
    </div>
    <select aria-label="Compare episode" value={index} onChange={e=>select(+e.target.value)}>
     {rows.map((r,i)=><option key={r.id} value={i}>{episode(r.id)} · {state(r)}</option>)}
    </select>
    <div className="cm-detail" key={row.id} role="region" aria-label="Review choices" tabIndex={0}>
     <Difference data={data} row={row} pick={choices[row.id]}
      choose={p=>set(prev=>({...prev,[row.id]:{...prev[row.id],...p}}))}/>
    </div>
   </div>:<div className="cm-empty"><h3>No new decisions or notes</h3><p>Your current review already covers this file.</p></div>}
   {!!holds.length&&<div className="cm-impact" role="status">{holds.map(h=><div key={h.id}>
    <b>Recovery {h.id} · {h.held?'On hold':'Hold lifted'}</b> · {count(h.rows)} rows · Earlier grip in episode {h.source}
    {h.confirmed&&(h.held?' · Confirmation paused':' · Confirmation active')}
   </div>)}</div>}
   <div className="cm-actions">
    <div role="status"><b>{remaining?remaining+' to resolve':changes.length+' '+(changes.length===1?'episode changes':'episodes change')}</b>
     <p title="Full episodes before trimming">{semantic?'Confirmed':'Kept'} rows · {count(before.keptRows)} → {count(after.keptRows)}</p>
    </div>
    <button className="cm-restore" onClick={restore}>Replace instead…</button>
    <button onClick={cancel}>Cancel</button>
    {remaining&&target!==undefined?<button className="cm-go" onClick={()=>select(rows.findIndex(r=>r.id===target))}>Next conflict <ArrowRight/></button>:
     <button disabled={!next} className="cm-go" onClick={()=>{if(next)apply(next,changes.length)}}>Apply merge</button>}
   </div>
  </div>
 </dialog>
}
