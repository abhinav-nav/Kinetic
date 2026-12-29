import {useEffect,useRef,useState} from 'react'
import {ArrowRight,ArrowUpRight,Check,Download,LoaderCircle,RotateCcw,ShieldCheck,Square} from 'lucide-react'
import {strToU8,zipSync} from 'fflate'
import {Brand} from './Brand.tsx'
import {runFit,type Report} from './studioRuns.ts'
import {saveAs} from './studioProject.ts'
import {evidence,preparePair,referenceHash,verifyPair,type CaseId} from './runComparison.ts'
import './type/brand.css'
import './comparison.css'

const id:CaseId=new URLSearchParams(location.search).get('episode')==='50'?50:20
const audit=evidence(id)
type Result={report:Report,archive:Blob}
type Done={metrics:ReturnType<typeof verifyPair>,held:Result,restored:Result,project:string}
const steps=['Verify 53 UR5 episodes','Train with eight holds','Restore episode '+id+' and refit','Check both controls']
const score=(n:number)=>n.toFixed(6)
function Film(){
 const [which,select]=useState(1)
 const [failed,error]=useState(false)
 const ref=useRef<HTMLVideoElement>(null)
 const episode=which===0?audit.prior:id
 const frame=which===0?0:which===1?audit.red:audit.blue
 function seek(){
  const v=ref.current
  if(v&&v.readyState>=1)v.currentTime=(frame+.1)/30
 }
 useEffect(()=>{seek()},[which])
 return <section className="rc-film">
  <div className="rc-top"><b>Wrist camera</b><code>EP {episode} · 30 Hz</code></div>
  {failed?<div className="rc-unavailable">
   <p role="status">Camera unavailable. Training can continue with the recorded data.</p>
   <button onClick={()=>error(false)}><RotateCcw size={15}/> Retry camera</button>
  </div>:
  <video key={episode} ref={ref} muted playsInline controls preload="auto" aria-label={'UR5 wrist camera episode '+episode}
   onError={e=>{if(e.currentTarget===ref.current)error(true)}} onLoadedMetadata={seek} src={'/assets/field-ur5-'+episode+'-1.mp4'}/>}
  <div className="rc-picks">{['Prior · '+audit.prior,'Red · F'+audit.red,'Blue · F'+audit.blue].map((label,i)=>
   <button key={label} aria-pressed={i===which} onClick={()=>{ref.current?.pause();error(false);if(which===i&&ref.current)seek();else select(i)}}>{label}</button>)}</div>
  <div className="rc-audit"><code>Saved Sarvam review</code>
   <h2><del>Return</del> <ins>Place</ins> the red cylinder</h2>
   <p>Clef identified red, then blue. Prism checked the order and destination. Episode {audit.prior} shows no earlier grip to support “return” in the 105B label.</p>
   <a href={'/studio?example='+id}>Review the original in Studio <ArrowUpRight size={15}/></a>
  </div>
 </section>
}

async function download(done:Done){
 const summary={version:1,dataset:'EvntCN/ur5-pickplace-2obj',snapshot:referenceHash,
  analysis:'Counterfactual offline action prediction. No reviewer approval or robot rollout.',
  audit,settings:{epochs:6,seed:42,trimSeconds:0.5},scores:done.metrics,validation:done.held.report.split.validation,
  metric:'Normalized mean absolute action error. Change is percent relative to eight holds.'}
 const files=zipSync({
  'comparison.json':strToU8(JSON.stringify(summary,null,2)),
  'eight-holds.zip':new Uint8Array(await done.held.archive.arrayBuffer()),
  'restored.zip':new Uint8Array(await done.restored.archive.arrayBuffer()),
  'restored.kproject':strToU8(done.project),
  'README.txt':strToU8('Two checkpoint bundles with metrics, predictions and model cards. In Kinetic Studio, choose Open project file and select this ZIP or restored.kproject. Choose Train & compare to refit locally. This is a what-if test only.\nEvntCN/ur5-pickplace-2obj, CC BY 4.0. Converted to telemetry with Kinetic.\nhttps://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj\nhttps://creativecommons.org/licenses/by/4.0/\nhttps://github.com/abhinav-nav/Kinetic/blob/main/studio/reference/HOLDS.md\n')
 },{level:1})
 saveAs('Kinetic-UR5-'+id+'-comparison.zip',new Blob([new Uint8Array(files)],{type:'application/zip'}))
}
function Results({done}:{done:Done}){
 const [busy,work]=useState(false),[error,warn]=useState(false)
 const {before,after,change,full,frames}=done.metrics
 const values=[['Unfiltered',16570,full],['Eight holds',14181,before],['Restore '+id,14181+frames,after]] as const
 const best=Math.min(full,before,after)
 return <>
  <div className="rc-ready"><ShieldCheck size={17}/> Verified on this device</div>
  <h2>{Math.abs(change).toFixed(2)}% {change<0?'lower':change>0?'higher':'change in'} error</h2>
  <p>Restoring {frames} frames {change<0?'helped':change>0?'hurt':'tied'} against eight holds. {best===full?'Keeping all the data still gave the lowest error.':'Compare the unfiltered control below.'}</p>
  <table><caption>Normalized action error · lower is better</caption>
   <thead><tr><th>Training set</th><th>Frames</th><th>Error ↓</th></tr></thead>
   <tbody>{values.map(([name,count,value])=><tr key={name} data-best={value===best}><th>{name}</th><td>{count.toLocaleString('en-US')}</td><td>{score(value)}</td></tr>)}</tbody>
  </table>
  <div className="rc-ok"><Check size={16}/> Same 4,043 validation frames and unfiltered score</div>
  <button className="rc-download" disabled={busy} onClick={()=>{work(true);warn(false);void download(done).catch(()=>warn(true)).finally(()=>work(false))}}>
   <Download size={18}/>{busy?'Packaging…':'Download policies and project'}</button>
  <p>To refit, select this ZIP in <a href="/studio">Studio</a> under Open project file.</p>
  {error&&<p role="alert">Export failed. Try again with more free memory.</p>}
  <a className="rc-link" href={'/?hold='+id+'#benchmarks'}>Compare against ten seeds <ArrowUpRight size={15}/></a>
 </>
}
export default function ComparisonRun(){
 const [stage,step]=useState(0),[progress,tell]=useState('Reading the recorded state and action log…')
 const [result,finish]=useState<Done>(),[error,warn]=useState(''),[iteration,restart]=useState(0)
 const cancel=useRef<()=>void>(()=>{})
 useEffect(()=>{
  let active=true,stop:(()=>void)|undefined
  function stopAll(){active=false;stop?.()}
  cancel.current=()=>{stopAll();warn('Training stopped. Nothing was saved.')}
  const pagehide=()=>{if(active)cancel.current()}
  window.addEventListener('pagehide',pagehide)
  const run=async()=>{
   const pair=await preparePair(id)
   if(!active)return
   const fit=async(payload:string,i:number)=>{
    step(i);tell('Starting the local Python worker…')
    const job=runFit(payload,s=>{if(active)tell(s)})
    stop=job.cancel
    return job.promise
   }
   const held=await fit(pair.held,1)
   if(!active)return
   const restored=await fit(pair.restored,2)
   if(!active)return
   step(3);tell('Comparing split, frame counts and unfiltered controls…')
   const metrics=verifyPair(id,held.report,restored.report)
   finish({metrics,held,restored,project:pair.restored})
   active=false
  }
  void run().catch(e=>{if(active)warn(e instanceof Error?e.message:'Training failed. Try again.')})
  return ()=>{stopAll();window.removeEventListener('pagehide',pagehide)}
 },[iteration])
 const reset=()=>{warn('');finish(undefined);step(0);tell('Reading the recording…');restart(n=>n+1)}
 const epoch=progress.match(/Training (unfiltered|curated) policy · epoch (\d+)/)
 const progressPct=stage===0?3:stage===3?98:10+(stage-1)*43+(epoch?((epoch[1]==='curated'?6:0)+Number(epoch[2]))*3.4:0)
 return <div className="rc">
  <header><a href="/" aria-label="Kinetic home"><Brand/></a><span>Policy comparison</span><a href="/studio">Open Studio <ArrowUpRight size={16}/></a></header>
  <main>
   <div className="rc-over"><code>UR5 · Episode {id}</code><span>Local CPU · Seed 42 · 6 epochs</span></div>
   <h1>What if we keep the motion?</h1>
   <p className="rc-sub">Train twice on the same recordings. Only one clip changes status. The original review stays intact.</p>
   <div className="rc-grid">
    <Film/>
    <section className="rc-run" aria-label="Training comparison" aria-live="polite">
     {result?<Results done={result}/>:error?<><h2>Run interrupted</h2><p role="alert">{error}</p><button className="rc-download" onClick={reset}><RotateCcw size={16}/> Retry</button>
      <a href={'/?hold='+id+'#benchmarks'}>Open published results <ArrowRight size={14}/></a></>:<>
      <code className="rc-working"><LoaderCircle size={17}/> Training on this device</code>
      <h2>{steps[stage]}</h2><p>{progress}</p>
      <progress value={progressPct} max="100" aria-label="Training progress"/>
      <ol>{steps.map((s,i)=><li key={s} data-current={i===stage} data-past={i<stage}><i>{i<stage?<Check size={16}/>:i+1}</i>{s}</li>)}</ol>
      <p className="rc-note">The first run downloads a 14 MB Python worker. No account, model credits or uploads needed.</p>
      <button className="rc-stop" onClick={()=>cancel.current()}><Square size={13}/> Stop training</button></>}
    </section>
   </div>
   <div className="rc-bottom">
    <div><h3>What changed?</h3><p>The restored run includes episode {id} and trims repeats after 0.5 seconds, just like the held run. The policy learns from robot states. The corrected text travels with the export as metadata.</p></div>
    <div><h3>What counts as evidence?</h3><p>Both fits use 27 training recordings and seven separate validation recordings. This measures offline prediction error. Physical task success remains untested.</p></div>
   </div>
   <footer><a href="https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj">EvntCN UR5 · CC BY 4.0 ↗</a>
    <a href="https://github.com/abhinav-nav/Kinetic/blob/main/studio/reference/HOLDS.md">Python method ↗</a>
    <a href="/#aloha">See the ALOHA study ↗</a>
    {result&&<button onClick={reset}><RotateCcw size={14}/> Run again</button>}</footer>
  </main>
 </div>
}
