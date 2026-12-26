import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowRight,CheckCircle2,ChevronRight,Download,FileArchive,RefreshCw} from 'lucide-react'
import {checkReceipt,maxSplitBytes,splitImpact,type CheckSource,type SplitProof} from './checkSplit.ts'
import {issueRow,type Dataset} from './desk.ts'
import {labelPin} from './reviewQueue.ts'
import {download} from './archive.ts'
import type {Visit} from './SplitReviews.tsx'
import './checkSplit.css'

const amount=(n:number)=>n.toLocaleString('en-US')
const changes={withdraw:'−',downgrade:'To draft',add:'+',approve:'Reviewed',review:'Updated'}
type Difference=ReturnType<typeof splitImpact>['rows'][number]
type Props={data:Dataset,proof?:SplitProof,store:(proof?:SplitProof)=>void,open:(visit:Omit<Visit,'back'>)=>void,prepare:(proof:SplitProof)=>void}

function Results({proof,data,open,prepare,save}:{proof:SplitProof,save:()=>void}&Pick<Props,'data'|'open'|'prepare'>){
 const {before,after,rows,summary,runAdded}=useMemo(()=>splitImpact(data,proof),[data,proof])
 const {withdraw,add,downgrade,approve}=summary
 const {semantic,windows,trim}=proof.options
 const training=!!(withdraw||add||downgrade||approve)
 const [limit,expand]=useState(10)
 function inspect(row:Difference){
  const episode=row.blockedBy?.episode??row.episode
  const n=data.report.episodes.findIndex(e=>e.episodeIndex===episode)
  const ep=data.report.episodes[n]
  const pin=data.checks[episode]?.flag??proof.checks[episode]?.flag??(semantic?labelPin(data,n):undefined)
  open({check:{semantic:!!semantic||!!data.checks[episode]?.flag,subject:row.episode},target:{n,episode,split:row.split,
   frame:pin?.frame??issueRow(ep,ep.issues[0]),camera:pin?.camera??0}})
 }
 return <>
  <div className="cz-match">
   <CheckCircle2/><div><b>Exact ZIP match</b>
    <span>{proof.files} files · {proof.clips?proof.clips+' camera copies':'Video references'} · {before.pending?'Draft':'Reviewed'}</span></div>
  </div>
  <div className="cz-comparison">
   <h3>{training?'Training selection changed':rows.length||runAdded?'Only the review changed':'Up to date'}</h3>
   <p>{semantic?'Training labels':'Original tasks'} · {trim?'Trimmed':'Full length'}{windows?' · '+windows.history+' state frames / '+windows.horizon+' actions':''}</p>
   <table>
    <thead><tr><th>Rows</th><th>In ZIP</th><th>Now</th></tr></thead>
    <tbody>{(['train','validation','rows'] as const).map(key=><tr key={key}>
     <th>{key==='rows'?'Total':key==='train'?'Train':'Validation'}</th>
     <td>{amount(before[key])}</td><td data-changed={before[key]!==after[key]}>{amount(after[key])}</td>
    </tr>)}</tbody>
   </table>
   <div className="cz-deltas" role="status">
    {withdraw>0&&<span data-warn>Remove {amount(withdraw)} rows</span>}
    {downgrade>0&&<span data-warn>{amount(downgrade)} back to draft</span>}
    {add>0&&<span>Add {amount(add)} rows</span>}
    {approve>0&&<span>{amount(approve)} now reviewed</span>}
   </div>
   {after.rows===0?<p className="cz-warn">No rows remain under these settings. Set this ZIP aside and review the source.</p>:
    !after.train||!after.validation?<p className="cz-warn">No {after.train?'validation':'training'} rows in the current selection.</p>:null}
  </div>
  <p>{proof.options.pending?'Original settings allow drafts. '+amount(after.pending)+' unreviewed '+(after.pending===1?'episode':'episodes')+' would be included.':'Compared with current decisions using the original settings.'} {training?'Rebuild the split before training.':'The selection still matches.'}</p>
  {rows.length>0&&<div className="cz-list">
   {rows.slice(0,limit).map(row=><button key={row.episode} onClick={()=>inspect(row)} aria-label={row.blockedBy?
    'Inspect episode '+row.blockedBy.episode+' holding episode '+row.episode:'Inspect changed episode '+row.episode}>
    <div><b>Episode {row.episode}</b><span>{row.split==='omit'?'Omitted':row.split+' · '+amount(row.rows)+' rows'}</span>
     <small>{row.previous===row.current?(row.current+' · Review edited'):row.previous+' → '+row.current}
      {row.blockedBy?' · F'+row.blockedBy.frame:''}</small></div>
    <strong data-kind={row.kind}>{changes[row.kind]}{(row.kind==='withdraw'||row.kind==='add')&&amount(row.rows)}</strong><ChevronRight/>
   </button>)}
   {limit<rows.length&&<button className="cz-more" onClick={()=>expand(n=>n+20)}>Show more · {rows.length-limit} left</button>}
  </div>}
  {runAdded&&<p>The original motion export predates the attached labels.</p>}
  {(rows.length>0||runAdded)&&after.rows>0&&<button className="cz-prepare" onClick={()=>prepare(proof)}>
   {proof.options.pending?'Open draft settings':'Open reviewed settings'}{proof.clips?' with clips':''} <ArrowRight/>
  </button>}
  <details className="cz-info">
   <summary>What was checked · {proof.sha256.slice(0,12)}</summary>
   <p>Kinetic rebuilt this ZIP from the open recording, the file’s review and its export settings. Every byte matched, including any bundled camera copies. Referenced clips outside the ZIP were not read.</p>
   <p>ZIP SHA-256<code>{proof.sha256}</code></p>
   <p>This checks consistency. It cannot verify the reviewer’s identity or physical task success.</p>
   <p>The report includes episode numbers, decisions, counts and checksums. It excludes notes and images.</p>
  </details>
  <button className="cz-download" onClick={save}><Download/>Download check JSON</button>
 </>
}

export function CheckSplit({data,proof,store,prepare,open}:Props){
 const picker=useRef<HTMLInputElement>(null)
 const job=useRef<Worker|null>(null)
 const [busy,status]=useState(''),[error,fail]=useState('')
 function stop(){
  job.current?.terminate()
  job.current=null
 }
 useEffect(()=>()=>stop(),[])
 function check(file:File){
  stop();fail('');store(undefined)
  if(!file.size||file.size>maxSplitBytes){fail('Select a nonempty split ZIP up to 128 MiB.');return}
  status('Opening split…')
  try{
   const worker=new Worker(new URL('./checkSplitWorker.ts',import.meta.url),{type:'module'})
   job.current=worker
   function finish(result?:SplitProof,error?:string){
    if(job.current!==worker)return
    stop();status('')
    if(result)store(result)
    else fail(error||'Could not check this ZIP. Reopen Kinetic and try again.')
   }
   worker.onmessage=({data})=>{
    if(job.current!==worker)return
    if(data.progress)status(data.progress)
    else finish(data.proof,data.error)
   }
   worker.onerror=e=>{e.preventDefault();finish()}
   worker.onmessageerror=()=>finish()
   const {pack,annotations,manifestHash,key,files}=data.field!
   const source:CheckSource={report:data.report,name:data.name,
    field:{pack,annotations,manifestHash,key,files:files?new Map():undefined}}
   worker.postMessage({source,file})
  }catch{stop();status('');fail('The verification worker is unavailable. Reopen Kinetic to retry.')}
 }
 async function save(){
  if(!proof)return
  try{download('kinetic-split-check.json',JSON.stringify(await checkReceipt(data,proof),null,2))}
  catch{fail('Could not create the check report. Reopen Kinetic and retry.')}
 }
 return <section className="cz-panel" aria-label="Check previous split"
  onDragOver={e=>{e.preventDefault();e.stopPropagation()}}
  onDrop={e=>{
   e.preventDefault();e.stopPropagation()
   if(job.current)return
   const files=e.dataTransfer.files
   if(files.length!==1){store(undefined);fail('Choose one split ZIP at a time.');return}
   check(files[0])
  }}>
  <input type="file" hidden aria-label="Previous split ZIP" ref={picker} accept=".zip,application/zip"
   onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)check(f)}}/>
  {busy?<div className="cz-intro"><FileArchive/><b role="status">{busy}</b>
   <button onClick={()=>{stop();status('')}}>Cancel check</button></div>:
   proof?<Results {...{data,proof,open,prepare,save}}/>:<div className="cz-intro">
    <FileArchive/><h3>Check a previous split</h3>
    <p>Drop or select a ZIP exported from this recording. See which training rows need to be removed or added after a review changes.</p>
    <button className="cz-prepare" onClick={()=>picker.current?.click()}>Choose split ZIP</button>
    <small>One original ZIP · Up to 128 MiB</small>
   </div>}
  {error&&<p role="alert">{error}</p>}
  {!busy&&proof&&<button className="cz-again" onClick={()=>picker.current?.click()}><RefreshCw/>Check another ZIP</button>}
  {!proof&&!busy&&<p>Files stay in this browser. Kinetic checks the export without running its scripts or importing its decisions.</p>}
 </section>
}
