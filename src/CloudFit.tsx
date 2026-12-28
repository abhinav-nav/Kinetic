import {robotArchive} from './robotArchive.ts'
import {digestOf,matchesRecording} from './cloudEvidence.ts'
import {PolicyAnalyst,AnalystExamples} from './PolicyAnalyst.tsx'
import CloudReview,{type Review,type ReviewIndex} from './CloudReview.tsx'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { unzipSync } from 'fflate'
import { ArrowRight, Check, Cloud, Database, Download, FileArchive, HardDrive, LoaderCircle, Upload } from 'lucide-react'
import { Brand } from './Brand'
import './type/brand.css'
import './cloud-fit.css'

const example = 'EvntCN/ur5-pickplace-2obj'
const endpoint = '/api/fit'
const archiveLimit = 2_800_000
const resultLimit = 4_000_000
const numeric = (value:number) => value.toLocaleString('en-US')
const score = (value:number) => value.toFixed(5)
const database = 'kinetic-cloud-results-v1'
type Limits = {
  maxZipBytes:number, maxResultBytes:number, maxTelemetryBytes:number, maxFiles:number,
  maxRows:number, maxEpisodes:number, maxAxes:number, epochs:number
}
type Report = {
  operator?:ReviewIndex,
  version:string, actions:string[], epochs:number, split:{train:number[],validation:number[]},
  counts:Record<'episodes'|'trainFrames'|'curatedFrames'|'validationFrames'|'validationEpisodes'|'removedFrames',number>,
  models:Record<'unfiltered'|'curated'|'baseline',{nmae:number}>,
  preview:{episode:number,actual:number[][],unfiltered:number[][],curated:number[][]},
  input:{source:string,provenance:string,sha256?:string}
}
type LocalRun = {digest:string, title:string, time:number, archive:Blob}
type Result = {run:LocalRun, report:Report}

class FitError extends Error {}

function checkLimits(value:Limits & {kinds:string[]}){
  const fields:(keyof Limits)[]=['maxZipBytes','maxResultBytes','maxTelemetryBytes','maxFiles','maxRows','maxEpisodes','maxAxes','epochs']
  if(!value.kinds.includes('hf')||!value.kinds.includes('zip')||
    !fields.every(key=>Number.isSafeInteger(value[key])&&value[key]>0))throw Error()
  return {...value,maxZipBytes:Math.min(archiveLimit,value.maxZipBytes),maxResultBytes:Math.min(resultLimit,value.maxResultBytes)}
}

// Inspect the directory only. Let the bounded server extractor decode the contents.
async function encodeZip(file:File, limits:Limits,expected?:string){
  if(!/\.zip$/i.test(file.name)||!file.size||file.size>limits.maxZipBytes)
    throw new FitError('Choose a nonempty ZIP up to '+numeric(limits.maxZipBytes)+' bytes.')
  const data = new Uint8Array(await file.arrayBuffer())
  if(expected!==undefined&&!await matchesRecording(data.buffer,expected))
    throw new FitError('This ZIP differs from the original. Choose the matching ZIP. Nothing was uploaded.')
  let count=0,total=0,metadata=0,shards=0
  try{
    unzipSync(data,{filter:entry=>{
      if(entry.name.endsWith('/'))return false
      total+=entry.originalSize
      if(++count>limits.maxFiles||total>limits.maxTelemetryBytes)
        throw new FitError('This archive exceeds the file or expanded size limit. Use a smaller recording set.')
      if(!/\.(json|jsonl|parquet)$/i.test(entry.name))
        throw new FitError('Remove video, images and other files. Include only LeRobot JSON, JSONL and Parquet files.')
      if(/(?:^|\/)meta\/info\.json$/.test(entry.name))metadata++
      if(/(?:^|\/)data\/.+\.parquet$/.test(entry.name))shards++
      return false
    }})
  }catch(e){
    if(e instanceof FitError)throw e
    throw new FitError('This ZIP could not be opened. Choose a complete LeRobot archive.')
  }
  if(metadata!==1||!shards)throw new FitError('Include one meta/info.json and the corresponding data folder with Parquet telemetry.')
  const chunks:string[]=[]
  for(let i=0;i<data.length;i+=16384)chunks.push(String.fromCharCode(...data.subarray(i,i+16384)))
  return btoa(chunks.join(''))
}

async function readResult(archive:Blob,expected:string|null,time=Date.now()):Promise<Result>{
  try{
    if(!archive.size||archive.size>resultLimit)throw Error()
    const bytes=await archive.arrayBuffer()
    const digest=await digestOf(bytes)
    if(expected&&digest!==expected)throw Error()
    const names=new Set<string>()
    const zip=unzipSync(new Uint8Array(bytes),{filter:entry=>{
      if(names.has(entry.name)||entry.originalSize>resultLimit)throw Error()
      names.add(entry.name)
      return entry.name==='metrics.json'
    }})
    if(!['policy.npz','unfiltered.npz','metrics.json','model-card.md','predict.py','SHA256SUMS'].every(n=>names.has(n)))throw Error()
    const report:Report=JSON.parse(new TextDecoder().decode(zip['metrics.json']))
    const {models,counts,actions,preview,input}=report
    if(report.version!=='kinetic.policy.v1'||!Array.isArray(actions)||!actions.length||actions.length>32||
      !actions.every(v=>typeof v==='string'&&v.length<=256)||!Number.isSafeInteger(report.epochs)||
      ![models.baseline,models.unfiltered,models.curated].every(v=>Number.isFinite(v.nmae)&&v.nmae>=0)||
      ![counts.episodes,counts.trainFrames,counts.curatedFrames,counts.removedFrames,counts.validationEpisodes,
        counts.validationFrames,preview.episode].every(v=>Number.isSafeInteger(v)&&v>=0)||
      counts.trainFrames-counts.removedFrames!==counts.curatedFrames||!counts.validationFrames||
      !preview.actual.length||preview.actual.length>240||
      ![preview.actual,preview.unfiltered,preview.curated].every(rows=>Array.isArray(rows)&&
        rows.length===preview.actual.length&&rows.every(row=>Array.isArray(row)&&row.length===actions.length&&row.every(Number.isFinite)))||
      typeof input.provenance!=='string'||typeof input.source!=='string'||
      (input.source==='zip'&&!/^[\da-f]{64}$/.test(input.sha256??'')))throw Error()
    const title=input.source==='zip'?'LeRobot ZIP · '+input.sha256!.slice(0,10):input.source.replace(/^hf:/,'')
    return {run:{archive,digest,time,title},report}
  }catch{
    throw new FitError('Could not verify the policy archive. Please run training again.')
  }
}

// Only an explicit save stores an archive. The upload and its filename never enter IndexedDB.
async function recent(change?:LocalRun|string):Promise<LocalRun[]>{
  if(!change&&indexedDB.databases&&!(await indexedDB.databases()).some(db=>db.name===database))return []
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(database,1)
    request.onupgradeneeded=()=>request.result.createObjectStore('runs',{keyPath:'digest'})
    request.onerror=request.onblocked=()=>reject(Error())
    request.onsuccess=()=>{
      const db=request.result
      const tx=db.transaction('runs',change?'readwrite':'readonly')
      const store=tx.objectStore('runs')
      if(typeof change==='string')store.delete(change)
      else if(change)store.put(change)
      let selected:LocalRun[]=[]
      const all=store.getAll()
      all.onsuccess=()=>{
        const rows=(all.result as LocalRun[]).filter(r=>r&&r.archive instanceof Blob&&r.archive.size<=resultLimit&&
          typeof r.title==='string'&&typeof r.digest==='string'&&Number.isFinite(r.time)).sort((a,b)=>b.time-a.time)
        if(change)for(const old of rows.slice(5))store.delete(old.digest)
        selected=rows.slice(0,5)
      }
      tx.oncomplete=()=>{db.close();resolve(selected)}
      tx.onabort=()=>{db.close();reject(Error())}
    }
  })
}

function ActionPreview({report,axis,setAxis}:{report:Report,axis:number,setAxis:(n:number)=>void}){
  const {preview,actions}=report
  const lines=[preview.actual,preview.unfiltered,preview.curated].map(rows=>rows.map(row=>row[axis]))
  const low=Math.min(...lines.flat()),high=Math.max(...lines.flat())
  const x=(i:number)=>20+i*720/Math.max(1,lines[0].length-1)
  const y=(v:number)=>high===low?87:155-(v-low)*136/(high-low)
  return <div className="cf-trace">
    <div className="cf-row">
      <h3>Validation episode {preview.episode}</h3>
      <select aria-label="Action channel" value={axis} onChange={e=>setAxis(Number(e.target.value))}>
        {actions.map((name,i)=><option value={i} key={i}>{name}</option>)}
      </select>
    </div>
    <svg viewBox="0 0 760 174" preserveAspectRatio="none" role="img" aria-label={'Predicted and recorded '+actions[axis]+' across '+lines[0].length+' frames'}>
      {[19,53,87,121,155].map(v=><path d={'M20 '+v+'H740'} key={v} stroke="#e0e6e3"/>)}
      {lines.map((line,j)=><g key={j} className={'cf-line-'+j}>
        {line.length===1?<circle cx="380" cy={y(line[0])} r={6-j*2}/>:<polyline fill="none" stroke="currentColor"
          vectorEffect="non-scaling-stroke" strokeWidth={j===0?2:1.5} strokeLinejoin="round" strokeDasharray={j===1?'5 3':undefined}
          points={line.map((v,i)=>x(i)+','+y(v)).join(' ')}/>}
      </g>)}
    </svg>
    <div className="cf-legend"><span>Recorded</span><span>All data</span><span>Curated</span><small>{lines[0].length} frames</small></div>
  </div>
}

function Plan({limits}:{limits:Limits|null}){
  // Illustrative 10 Hz command stream. Retain five samples of an unchanged command.
  const samples=[64,53,61,46,36,30,30,30,30,30,30,30,30,30,30,44,51,40,51,59]
  return <aside className="cf-panel cf-plan">
    <div className="cf-row"><h2>Two policies, one test</h2>{limits&&<small>{limits.epochs} epochs each</small>}</div>
    <p>Both models learn to predict actions from current and past robot states.</p>
    <figure>
      <svg viewBox="0 0 334 85" aria-hidden="true">
        <path d="M12 70H322M12 50H322M12 30H322M12 10H322" stroke="#35554b"/>
        <rect x="165" width="78" y="5" height="71" rx="6" fill="#45634e"/>
        <polyline fill="none" stroke="#b7e7cc" strokeWidth="1.6" points={samples.map((v,i)=>12+16*i+','+v).join(' ')}/>
        {samples.map((v,i)=><circle key={i} cx={12+i*16} cy={v} r="3.3" fill={i>=10&&i<15?'#f4c384':'#b7e7cc'}/>)}
      </svg>
      <figcaption><span>Kept</span><span>Trimmed</span><small>Example · 10 Hz</small></figcaption>
    </figure>
    <p>One uses every training frame. The other trims commands repeated beyond half a second. Both face the same unseen recordings.</p>
    <div className="cf-footnote"><FileArchive size={18}/>Download both NumPy policies, metrics, model card and Python inference script.</div>
  </aside>
}

function Output({result,previous,saved,saving,onSave}:{result:Result,previous:Report|null,saved:boolean,saving:boolean,onSave:()=>void}){
  const [axis,setAxis]=useState(0)
  const {run,report}=result
  const {counts,models,input}=report
  const [href,setHref]=useState('')
  useEffect(()=>{
    const url=URL.createObjectURL(run.archive)
    setHref(url)
    return ()=>URL.revokeObjectURL(url)
  },[run])
  const base=models.unfiltered.nmae,after=models.curated.nmae
  const difference=base?100*Math.abs(after-base)/base:0
  const holds=report.operator?.decisions.filter(e=>e.action==='hold').length??0
  const selection=holds?'Trimming and holding '+holds+' episode'+(holds===1?'':'s'):'Trimming'
  const summary=after===base?'Both policies had the same error.':!base?'The all-data model matched every validation action.':
    selection+' '+(after>base?'raised':'lowered')+' validation error by '+(difference<.01?'less than 0.01':difference.toFixed(2))+'%.'
  return <>
    <div className="cf-row"><h2>Policy comparison</h2><small>{report.epochs} epochs · {counts.episodes} episodes</small></div>
    <p className="cf-provenance">{input.provenance}{input.sha256&&' · SHA-256 '+input.sha256}</p>
    <div className="cf-scores">
      <div>All training data<b>{score(base)}</b><span>{numeric(counts.trainFrames)} frames</span></div>
      <div>Curated data<b>{score(after)}</b><span>{numeric(counts.curatedFrames)} frames</span></div>
      <div>Constant baseline<b>{score(models.baseline.nmae)}</b><span>Mean action</span></div>
    </div>
    <p><strong>{summary}</strong> All scores are normalized mean absolute errors across {numeric(counts.validationFrames)} held-out frames from {counts.validationEpisodes} episodes. Lower means closer to recorded actions.</p>
    <ActionPreview report={report} axis={axis} setAxis={setAxis}/>
    <p>These are offline predictions. Physical task success and safety are untested.</p>
    <div className="cf-actions">
      {href&&<a className="cf-primary" download="kinetic-policy.zip" href={href}><Download size={17}/>Download both policies</a>}
      <button type="button" onClick={onSave} disabled={saving||saved}>
        {saved?<Check size={16}/>:<HardDrive size={16}/>}{saved?'Saved in this browser':'Save in this browser'}
      </button>
    </div>
    <p className="cf-fine">Saved ZIPs include a preview of recorded states and actions. This browser keeps up to five saved runs, replacing the oldest.</p>
    {report.operator&&<PolicyAnalyst report={report} previous={previous} axes={report.actions} inspect={i=>{
      setAxis(i);document.querySelector('.cf-trace')?.scrollIntoView({block:'center'})
    }}/>}
  </>
}

export default function CloudFit(){
  const [limits,setLimits]=useState<Limits|null>(null)
  const [worker,setWorker]=useState<'checking'|'ready'|'unavailable'>('checking')
  const [retry,setRetry]=useState(0)
  const [kind,setKind]=useState<'hf'|'zip'>('hf')
  const [source,setSource]=useState(example)
  const selection=useRef(0)
  const [checkedPaths,preview]=useState<string[]>([])
  const [file,setFile]=useState<File|null>(null)
  const [dragging,setDragging]=useState(false)
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [elapsed,setElapsed]=useState(0)
  const [result,setResult]=useState<Result|null>(null)
  const [previous,compare]=useState<Report|null>(null)
  const [saved,setSaved]=useState<LocalRun[]>([])
  const [saving,setSaving]=useState(false)
  const [storeError,setStoreError]=useState('')
  const controller=useRef<AbortController|null>(null)
  const output=useRef<HTMLElement>(null)
  const picker=useRef<HTMLInputElement>(null)

  useEffect(()=>{
    const check=new AbortController()
    const timer=setTimeout(()=>check.abort(),20_000)
    let active=true
    setWorker('checking')
    fetch(endpoint,{cache:'no-store',credentials:'omit',redirect:'error',signal:check.signal})
      .then(response=>{if(!response.ok)throw Error();return response.json()})
      .then(checkLimits)
      .then(info=>{if(active){setLimits(info);setWorker('ready')}})
      .catch(()=>{if(active)setWorker('unavailable')})
      .finally(()=>clearTimeout(timer))
    return ()=>{active=false;clearTimeout(timer);check.abort()}
  },[retry])

  useEffect(()=>{
    let active=true
    recent().then(rows=>{if(active)setSaved(rows)}).catch(()=>{})
    return ()=>{active=false;controller.current?.abort()}
  },[])
  useEffect(()=>{
    if(result)output.current?.scrollIntoView({block:'nearest'})
  },[result])
  useEffect(()=>{
    if(!busy)return
    const start=Date.now()
    const timer=setInterval(()=>setElapsed(Math.floor((Date.now()-start)/1000)),1000)
    return ()=>clearInterval(timer)
  },[busy])

  async function fit(event?:FormEvent,review?:Review){
    event?.preventDefault()
    const mode=review?(review.snapshot.startsWith('hf:')?'hf':'zip'):kind
    if(controller.current||!limits||worker!=='ready'||saving)return
    const name=review&&mode==='hf'?review.snapshot.slice(3):source.trim()
    if(mode==='hf'&&(!/^[\w][\w.-]{0,95}\/[\w][\w.-]{0,95}(?:@[0-9a-fA-F]{40})?$/.test(name)||name.includes('..'))){
      setError('Enter a public dataset ID such as owner/dataset. You can append @ and a 40-character revision.')
      return
    }
    if(mode==='zip'&&!file){setError('Choose a LeRobot ZIP first.');return}
    const current=new AbortController()
    controller.current=current
    setBusy(true)
    setElapsed(0)
    setError('')
    setStoreError('')
    setStatus(mode==='hf'?'Sending the public dataset ID…':'Checking the ZIP in this browser…')
    let timedOut=false
    const timer=setTimeout(()=>{timedOut=true;current.abort()},90_000)
    try{
      const data=mode==='hf'?{kind:mode,source:name}:{kind:mode,data:await encodeZip(file!,limits,review?.snapshot)}
      current.signal.throwIfAborted()
      if(!review)setResult(null)
      setStatus('Waiting for both policies and their validation scores…')
      const response=await fetch(endpoint,{
        method:'POST',credentials:'omit',redirect:'error',cache:'no-store',signal:current.signal,
        headers:{'Content-Type':'application/json','X-Kinetic':'1'},body:JSON.stringify(review?.decisions.length?{...data,review}:data)
      })
      if(!response.ok){
        const failure=await response.json().catch(()=>null)
        throw new FitError(typeof failure?.error==='string'?failure.error.slice(0,360):
          'Training could not finish. Retry with a smaller dataset or use browser training.')
      }
      if(!response.headers.get('content-type')?.startsWith('application/zip')||
        Number(response.headers.get('content-length'))>limits.maxResultBytes)
        throw new FitError('The worker did not return a supported policy ZIP.')
      setStatus('Checking the returned archive…')
      const ready=await readResult(await response.blob(),response.headers.get('X-Checksum-SHA256'))
      current.signal.throwIfAborted()
      if(review&&(!ready.report.operator||ready.report.operator.snapshot!==review.snapshot||
          JSON.stringify(ready.report.operator.decisions)!==JSON.stringify(review.decisions)||
          ready.report.counts.validationFrames!==result?.report.counts.validationFrames||
          JSON.stringify(ready.report.split)!==JSON.stringify(result.report.split)))
        throw new FitError('The worker returned a different snapshot, split or review. Your previous fit is still open.')
      compare(review&&result?result.report:null)
      setResult(ready)
      setStatus('Both policies are ready.')
    }catch(e){
      setStatus('')
      setError(current.signal.aborted?(timedOut?'The worker took too long. Try a smaller dataset.':
        'Stopped waiting. The worker may still finish the request.'):e instanceof FitError?e.message:
        'The training worker could not be reached. Check your connection and try again.')
    }finally{
      clearTimeout(timer)
      controller.current=null
      setBusy(false)
    }
  }

  async function choose(next:File|undefined){
    if(!next||busy)return
    const serial=++selection.current
    setFile(null);preview([]);setError('');setStatus('Inspecting ZIP on this device…')
    try{
      const plan=await robotArchive(next)
      if(serial!==selection.current)return
      if(!plan)throw new FitError('Select a LeRobot archive with meta/info.json and data shards.')
      setFile(plan.file);preview(plan.members)
      setStatus('Ready to send '+plan.members.length+' telemetry and metadata files. '+(plan.cameras+plan.skipped)+' other files excluded.')
    }catch(e){
      if(serial!==selection.current)return
      setStatus('');setError(e instanceof Error?e.message:'Choose a complete LeRobot ZIP.')
    }
  }

  async function store(change:LocalRun|string){
    setSaving(true)
    setStoreError('')
    try{setSaved(await recent(change))}
    catch{setStoreError('Browser storage is unavailable or full. Download the ZIP to keep your results.')}
    finally{setSaving(false)}
  }
  async function open(run:LocalRun){
    setSaving(true)
    setStoreError('')
    try{
      const ready=await readResult(run.archive,run.digest,run.time)
      setError('')
      setStatus('')
      compare(null)
      setResult(ready)
    }catch{setStoreError('The saved ZIP could not be verified. Try another run.')}
    finally{setSaving(false)}
  }

  return <div className="cf">
    <header><nav aria-label="Kinetic">
      <a className="cf-brand" href="/" aria-label="Kinetic home"><Brand/></a>
      <div><a href="/">Home</a><a href="/review">Operator review</a><a href="/train">Browser training</a></div>
      <small className={'cf-state '+worker}><i/>{worker==='ready'?'Worker ready':worker==='checking'?'Connecting':'Worker unavailable'}</small>
    </nav></header>
    <main>
      <h1>Train on a LeRobot dataset</h1>
      <p className="cf-lead">Compare two policies on unseen recordings. Start with the public UR5 example or bring your own data.</p>
      <div className="cf-grid">
        <form className="cf-panel cf-form" onSubmit={fit}>
          <h2>Choose a dataset</h2>
          <div className="cf-switch" role="group" aria-label="Dataset source">
            {(['hf','zip'] as const).map(option=>
              <button type="button" key={option} aria-pressed={kind===option} disabled={busy}
                onClick={()=>{setKind(option);setError('');setStatus('')}}>
                {option==='hf'?<><Database size={17}/>Hugging Face</>:<><FileArchive size={17}/>LeRobot ZIP</>}
              </button>)}
          </div>
          {kind==='hf'?<div className="cf-input">
            <div className="cf-row"><label htmlFor="cf-source">Public dataset ID</label>
              {source!==example&&<button type="button" className="cf-link" disabled={busy} onClick={()=>{setSource(example);setError('')}}>Use UR5 example</button>}
            </div>
            <input type="text" id="cf-source" value={source} autoComplete="off" spellCheck={false}
              disabled={busy} maxLength={234} placeholder="owner/dataset"
              onChange={e=>{setSource(e.target.value);setError('');setStatus('')}}/>
            <p className="cf-fine">Public, ungated repositories only. Append @ and a 40-character revision to pin a snapshot.</p>
          </div>:<div className="cf-input">
            <input ref={picker} type="file" aria-label="LeRobot ZIP file" hidden accept=".zip,application/zip" disabled={busy}
              onChange={e=>{choose(e.currentTarget.files?.[0]);e.currentTarget.value=''}}/>
            <button type="button" disabled={busy} className={'cf-drop'+(dragging?' drag':'')} onClick={()=>picker.current?.click()}
              onDragOver={e=>{e.preventDefault();if(!busy)setDragging(true)}} onDragLeave={()=>setDragging(false)}
              onDrop={e=>{e.preventDefault();setDragging(false);choose(e.dataTransfer.files[0])}}>
              <Upload size={18}/>{file?file.name+' · '+numeric(file.size)+' bytes':'Choose or drop a ZIP'}
            </button>
            <p className="cf-fine">Select up to 512 MiB. Kinetic extracts up to {numeric(limits?.maxZipBytes??archiveLimit)} compressed bytes of telemetry and metadata locally. Camera files stay on this device.</p>
            {!!checkedPaths.length&&<details><summary>Review files to send</summary>{checkedPaths.map(path=><p key={path} className="cf-fine">{path}</p>)}</details>}
          </div>}
          <details><summary>Accepted data and limits</summary>
            <p>LeRobot v2.1 or v3.0 with numeric observation.state and action channels. Include every episode and at least two independent recording groups.</p>
            {limits&&<p>2–{limits.maxEpisodes} episodes · {numeric(limits.maxRows)} frames · {limits.maxAxes} channels per vector · {limits.maxFiles} files · {limits.maxTelemetryBytes/1048576} MiB expanded</p>}
          </details>
          <div className="cf-notice"><Cloud size={19}/><p>
            {kind==='hf'?'Starting sends the dataset ID to a temporary Vercel worker that fetches public telemetry from Hugging Face.':
              'Starting sends only the selected telemetry and metadata to a temporary Vercel worker. Only send recordings you have permission to share.'}
            {' '}For local CSV or JSONL, use <a href="/train">browser training</a>.
          </p></div>
          {worker==='unavailable'?<button type="button" onClick={()=>setRetry(n=>n+1)}>Retry connection</button>:
            <button className="cf-primary" type="submit" disabled={busy||saving||worker!=='ready'||(kind==='zip'&&!file)}>
              {busy?<><LoaderCircle className="cf-spin" size={18}/>Training · {elapsed}s</>:<>Start training<ArrowRight size={18}/></>}
            </button>}
          <div aria-live="polite" className="cf-status">{status}{busy&&<button type="button" className="cf-link" onClick={()=>controller.current?.abort()}>Stop waiting</button>}</div>
          {error&&<p className="cf-error" role="alert">{error}</p>}
        </form>
        <Plan limits={limits}/>
      </div>
      {result&&<section className="cf-panel cf-result" ref={output} aria-label="Training results">
        <Output key={result.run.digest} result={result} previous={previous} saved={saved.some(s=>s.digest===result.run.digest)}
          saving={saving} onSave={()=>void store(result.run)}/>
        {previous&&<div role="status" className="cf-change">
          <strong>Effect of this review</strong>
          <p>Curated error {score(previous.models.curated.nmae)} → {score(result.report.models.curated.nmae)} · {numeric(previous.counts.curatedFrames)} → {numeric(result.report.counts.curatedFrames)} training frames. The same {numeric(previous.counts.validationFrames)} frames stayed in validation.</p>
        </div>}
        {result.report.operator?.training?.length?<CloudReview key={'edit-'+result.run.digest} index={result.report.operator}
          busy={busy||saving} zip={result.report.input.source==='zip'} file={file} onFit={edits=>void fit(undefined,edits)}/>:null}
        {error&&<p className="cf-error">{error}</p>}
      </section>}
      {storeError&&<p role="alert" className="cf-error">{storeError}</p>}
      {saved.length>0&&<section className="cf-panel cf-history">
        <div className="cf-row"><h2>Saved runs</h2><small>Only in this browser</small></div>
        {saved.map(row=><div className="cf-row cf-saved" key={row.digest}>
          <div><strong>{row.title}</strong><p className="cf-fine">{new Date(row.time).toLocaleString()} · {numeric(row.archive.size)} bytes</p></div>
          <div className="cf-actions">
            <button type="button" disabled={saving||busy} onClick={()=>void open(row)}>Open results</button>
            <button type="button" disabled={saving||busy} className="cf-link" onClick={()=>void store(row.digest)}>Remove</button>
          </div>
        </div>)}
      </section>}
      <AnalystExamples/>
      <footer>This cloud run uses numeric state and action data. To apply operator decisions to the saved UR5 example, open <a href="/review">Operator review</a>.</footer>
    </main>
  </div>
}
