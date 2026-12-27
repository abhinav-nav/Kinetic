import {useEffect,useRef,useState} from 'react'
import {ArrowRight,ArrowUpRight,Download,FolderOpen,FolderUp,Search,Trash2} from 'lucide-react'
import {collections,type Key} from './field.ts'
import {deleteProject,listProjects,projectError,projectLink,type ProjectCard} from './projects.ts'
import {sizeText} from './ProjectSave.tsx'
import run from './mined.json'
import {ProjectTransfer,type Transfer} from './ProjectTransfer.tsx'
import './projects.css'

const datasets:Key[]=['ur5','so101','d1v1']
function Reference({dataset}:{dataset:Key}){
 const data=collections[dataset],labels=run.labels[dataset],episode=dataset==='ur5'?16:0
 const recovery=labels.filter(l=>l.proposed.kind==='recovery').length
 const withheld=labels.filter(l=>l.flags.length>0).length
 const link='/?station&set='+dataset+'&episode='+episode+'&labels'
 return <article>
  <a className="kp-reference" href={link}>
   <div>
    <video aria-hidden="true" muted playsInline loop preload="metadata" src={'/assets/field-'+dataset+'-'+episode+'-0.mp4#t='+(dataset==='d1v1'?5.4:dataset==='so101'?6:2.4)}
     onPointerEnter={e=>{if(e.pointerType==='mouse'&&!matchMedia('(prefers-reduced-motion: reduce)').matches)void e.currentTarget.play().catch(()=>{})}}
     onPointerLeave={e=>e.currentTarget.pause()}/>
    <span>EP {String(episode).padStart(2,'0')} &nbsp; / &nbsp; {dataset==='ur5'?'Global':dataset==='so101'?'Fixed':'Wrist'}</span>
   </div>
   <h3>{data.name}<ArrowUpRight/></h3>
   <p>{labels.length} episodes · {recovery?recovery+' recovery candidates':withheld?withheld+' withheld label':'All labels eligible for review'}</p>
  </a>
  <a className="kp-src" href={'https://huggingface.co/datasets/'+data.id+'/tree/'+data.revision} target="_blank" rel="noreferrer">{data.id.split('/')[0]}</a>
  <span> · Resized · </span><a className="kp-src" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
 </article>
}

function ProjectRow({card,remove,backup}:{card:ProjectCard,remove:()=>void,backup:()=>void}){
 const href=projectLink(card.id),work=card.work,done=work?.finished??card.episodes-card.pending
 const last=new Date(card.updated)
 return <article className="kp-project">
  <div>
   <h3><a href={href}>{card.name}</a></h3>
   <p>{card.source} · {card.frames.toLocaleString('en-US')} rows</p>
   <time dateTime={last.toISOString()}>Saved {last.toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}{!!card.bytes&&' · '+sizeText(card.bytes)}</time>
  </div>
  <div className="kp-progress">
   <p>{done} of {card.episodes} reviewed</p>
   <progress max={card.episodes} value={done} aria-label="Episodes reviewed"/>
   {card.labels&&<span>{card.confirmed} {card.confirmed===1?'label':'labels'} {work?'confirmed':'saved'}{work?.paused?' · '+work.paused+' paused':''}</span>}
   {work&&work.kept>0&&card.labels&&<span>{work.keptRows.toLocaleString('en-US')} confirmed rows</span>}
  </div>
  <div className="kp-tasks">
   {work&&work.attention>0?<>
    {work.ready>0&&<a href={href+'&queue=ready'}>{work.ready} ready <ArrowUpRight/></a>}
    {work.linked>0&&<a href={href+'&queue=linked'}>{work.linked} linked {work.linked===1?'hold':'holds'} <ArrowUpRight/></a>}
    {work.withheld>0&&<a href={href+'&queue=withheld'}>{work.withheld} withheld <ArrowUpRight/></a>}
    {work.integrity>0&&<a href={href+'&queue=integrity'}>{work.integrity} on hold <ArrowUpRight/></a>}
   </>:card.pending>0&&<a href={href+'&queue=pending'}>{card.pending} pending <ArrowUpRight/></a>}
   {card.flagged>0&&<a href={href+'&queue=flagged'}>{card.flagged} flagged <ArrowUpRight/></a>}
   {!work&&card.hold>0&&<a href={href+'&queue=hold'}>{card.hold} on hold <ArrowUpRight/></a>}
   {(work?work.finished===card.episodes:!card.pending&&!card.flagged&&!card.hold)&&<span>Review complete</span>}
  </div>
  <div className="kp-links">
   <a href={href}>Resume <ArrowRight/></a>
   <button className="kp-backup" onClick={backup} aria-label={'Back up '+card.name}><Download/> Back up</button>
   <button onClick={remove} aria-label={'Delete '+card.name}><Trash2/></button>
  </div>
 </article>
}
export function ProjectLibrary(){
 const [cards,show]=useState<ProjectCard[]>()
 const [error,fail]=useState(''),[filter,search]=useState(''),[removing,ask]=useState<ProjectCard>()
 const confirm=useRef<HTMLDialogElement>(null)
 const picker=useRef<HTMLInputElement>(null)
 const [request,transfer]=useState<Transfer>()
 const revision=useRef(0)
 async function refresh(){
  const current=++revision.current
  try{const result=await listProjects();if(current===revision.current)show(result)}
  catch(e){if(current===revision.current)fail(projectError(e))}
 }
 useEffect(()=>{
  void refresh()
  const again=()=>void refresh()
  window.addEventListener('focus',again)
  window.addEventListener('pageshow',again)
  return ()=>{window.removeEventListener('focus',again);window.removeEventListener('pageshow',again)}
 },[])
 async function remove(){
  if(!removing)return
  try{await deleteProject(removing);fail('')}
  catch(e){fail(projectError(e))}
  confirm.current?.close()
  await refresh()
 }
 const visible=cards?.filter(c=>(c.name+' '+c.source).toLowerCase().includes(filter.trim().toLowerCase()))
 return <section className="kp-library" aria-labelledby="kp-title">
  <div className="kp-head">
   <div><h1 id="kp-title">Projects</h1>
   <p>{cards?.length?'Saved in this browser. Back up a project to continue on another device.':'Open a recording or start with a reference dataset. Choose Save project in the review station to pick up where you left off.'}</p></div>
   <div className="kp-menu">
    <input type="file" hidden ref={picker} aria-label="Project backup ZIP" accept=".zip,application/zip" onChange={e=>{
     const file=e.target.files?.[0]
     if(file)transfer({file})
     e.target.value=''
    }}/>
    <button onClick={()=>picker.current?.click()}><FolderUp/> Restore backup</button>
    <a href="/?station=import"><FolderOpen/> Open my data</a>
   </div>
  </div>
  {request&&<ProjectTransfer request={request} close={()=>{transfer(undefined);void refresh()}}/>}
  {!!error&&<p className="kp-error" role="alert">{error} <button onClick={()=>{fail('');void refresh()}}>Refresh</button></p>}
  {!error&&!cards&&<p role="status">Checking this browser…</p>}
  {!!cards?.length&&<section className="kp-list" aria-label="Saved projects">
   <div className="kp-list-head"><h2>Saved here <span>{cards.length}</span></h2>
    <label><Search/><input type="search" aria-label="Search projects" placeholder="Find a project" value={filter} onChange={e=>search(e.target.value)}/></label>
   </div>
   {!visible?.length&&<p role="status">No matching projects. <button onClick={()=>search('')}>Clear search</button></p>}
   {visible?.map(card=><ProjectRow card={card} key={card.id} backup={()=>transfer({card})} remove={()=>{ask(card);confirm.current?.showModal()}}/>)}
  </section>}
  <section className="kp-examples" aria-label="Reference datasets">
   <h2>Reference datasets</h2>
   <p>Inspect recorded camera views, robot actions and saved Sarvam predictions.</p>
   <div>{datasets.map(dataset=><Reference key={dataset} dataset={dataset}/>)}</div>
  </section>
  <dialog className="kp-dialog" ref={confirm} aria-labelledby="kp-remove-title" onClose={()=>ask(undefined)}>
   <h2 id="kp-remove-title">Delete {removing?.name}?</h2>
   <p>This removes the saved review and any copied files from this browser. Your original recordings and exports stay intact.</p>
   <div className="kp-actions">
    <button autoFocus onClick={()=>confirm.current?.close()}>Cancel</button>
    <button onClick={()=>void remove()}>Delete project</button>
   </div>
  </dialog>
 </section>
}
