import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowRight,CheckCircle2,Download,HardDrive} from 'lucide-react'
import type {FieldResult} from './field.ts'
import type {Snapshot,View} from './snapshot.ts'
import {prepare,preparedZip,selection,type Step} from './prepareClient.ts'
import {sizeText} from './ProjectSave.tsx'
import './prepare.css'

type Props={files:File[],source:Snapshot,views:View[],lock:(busy:boolean)=>void,ready:(data:FieldResult)=>void}
const message={
 copy:'Copying selected files locally',index:'Checking the episode index and samples',
 check:'Checking camera timing',encode:'Encoding aligned clips',verify:'Rechecking source data and clips',
 receive:'Receiving prepared files',audit:'Verifying the prepared folder in this browser'
}
const count=(n:number)=>n.toLocaleString('en-US')

export default function PrepareLocal({files,source,views,lock,ready}:Props){
 const choice=useMemo(()=>{
  try{return selection(files,source,views)}
  catch(e){return e instanceof Error?e.message:'Check the snapshot structure and try the command below.'}
 },[files,source,views])
 const [step,progress]=useState<Step>(),[error,fail]=useState(''),[cancelled,cancel]=useState(false)
 const [result,finish]=useState<Awaited<ReturnType<typeof prepare>>>(),[packing,pack]=useState(false)
 const active=useRef<AbortController|null>(null),live=useRef(true)
 useEffect(()=>{live.current=true;return ()=>{live.current=false;active.current?.abort()}},[])
 if(typeof choice==='string')return <p role="alert">{choice}</p>
 async function start(){
  if(result||active.current||typeof choice==='string')return
  const controller=new AbortController()
  active.current=controller
  lock(true);fail('');cancel(false);progress({phase:'copy',done:0,total:1})
  try{
   const prepared=await prepare(choice,source,controller.signal,update=>{
    if(live.current&&!controller.signal.aborted)progress(update)
   })
   if(live.current)finish(prepared)
  }catch(e){
   if(!live.current)return
   lock(false)
   if(controller.signal.aborted)cancel(true)
   else fail(e instanceof TypeError?'The local transfer stopped. Check that Kinetic is running and the original files are available.':
    e instanceof Error&&e.name==='Error'?e.message:'Preparation failed. Reopen the folder or use the command below.')
  }finally{
   active.current=null
   if(live.current)progress(undefined)
  }
 }
 async function download(){
  if(!result||packing)return
  pack(true);fail('')
  try{
   const blob=await preparedZip(result.files)
   if(!live.current)return
   const a=document.createElement('a')
   a.href=URL.createObjectURL(blob)
   a.download='kinetic-prepared-'+result.data.field.pack.revision.slice(0,10)+'.zip'
   a.click()
   setTimeout(()=>URL.revokeObjectURL(a.href),60000)
  }catch{if(live.current)fail('Could not make a ZIP. You can still open the recordings and save a project.')}
  finally{if(live.current)pack(false)}
 }
 const measured=step&&['check','encode','receive'].includes(step.phase)
 return <section className="prepare-local" aria-label="Local preparation" data-kind={result?'ready':step?'busy':'start'}>
  {result?<><h3 role="status"><CheckCircle2 size={18}/>Verified {count(result.files.length-1)} {result.files.length===2?'clip':'clips'} · {sizeText(result.total)}</h3>
   <p>Open the review and save a project to resume later. The ZIP includes the manifest and clips. Extract it to reopen or run the offline labeler.</p>
   <div className="prepare-actions">
    <button className="prepare-primary" disabled={packing} onClick={()=>ready(result.data)}>Open in review <ArrowRight size={16}/></button>
    <button disabled={packing} onClick={download}><Download size={16}/>{packing?'Packing…':'Download prepared ZIP'}</button>
    <button disabled={packing} onClick={()=>{lock(false);finish(undefined);fail('')}}>Change selection</button>
   </div>
  </>:step?<><h3 role="status">{message[step.phase]}{measured&&<span>{step.phase==='receive'?sizeText(step.done)+' / '+sizeText(step.total):count(step.done)+' / '+count(step.total)}</span>}</h3>
    <progress aria-label={message[step.phase]} value={measured?step.done:undefined} max={step.total}/>
    <div className="prepare-actions"><span>Large files may take several minutes. Closing this window cancels preparation.</span>
     <button onClick={()=>active.current?.abort()}>Cancel preparation</button></div>
  </>:<>
   <h3><HardDrive size={18}/>Private recording · {count(choice.chosen.length)} files · {sizeText(choice.bytes)}</h3>
   <p>Kinetic uses temporary copies of the index, segment tags, samples and selected MP4s on this computer. It checks timing and creates review clips without contacting Sarvam. Keep the originals.</p>
   <div className="prepare-actions">
    <button className="prepare-primary" onClick={start}>Prepare on this computer <ArrowRight size={16}/></button>
    {cancelled?<span role="status">Cancelled. No project changed.</span>:<span>For published data, use the command line below to keep attribution.</span>}
   </div>
  </>}
  {error&&<p role="alert">{error}</p>}
 </section>
}
