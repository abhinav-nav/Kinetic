import SpokenReview from './SpokenReview.tsx'
import {useTrial} from './useTrial.ts'
import {request,encode,shared} from './operatorClient.ts'
import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,Check,ChevronRight,FileText,Languages,SlidersHorizontal,Upload,Download,Undo2,BookOpen,Camera} from 'lucide-react'
import {Brand} from './Brand.tsx'
import {assess,trainEpisodes,readDecisions,storageKey,wrap,type Decision} from './operatorRules.ts'
import {exampleTranslation,languages} from './operatorLanguages.ts'
import sample from '../operator/operator-ocr-sample.json'
import './operator.css'

type Verdict={calls:number,matched:boolean,observed:string[],proposal:string,choice:string,confidence:number}
const episodeList=[...trainEpisodes].sort((a,b)=>Number(!a.hold)-Number(!b.hold)||a.id-b.id)
const example=languages.find(l=>l.code==='hi-IN')!
const uploadHelp='English procedures · PDF up to 4 pages or a JPEG or PNG · 2.8 MB'
const sourceKey=()=>localStorage.getItem(storageKey)
function saveFile(data:object,name:string){
 const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
 const a=document.createElement('a')
 a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
export default function OperatorReview(){
 const [origin,fromSpeech]=useState('')
 const params=new URLSearchParams(location.search)
 const initial=params.get('episode')==='14'?14:20
 const preset=languages.find(l=>l.code===params.get('sample')&&l.code!=='en-IN')
 const [selected,select]=useState(initial),[camera,setCamera]=useState(1)
 const ep=trainEpisodes.find(e=>e.id===selected)!
 const video=useRef<HTMLVideoElement>(null)
 const [frame,setFrame]=useState(initial===14?60:153)
 const [brief,edit]=useState(initial===14?'Place the blue cube in the storage box. Return the red cylinder to the storage box. Leave all other objects outside the box.':sample.text),[docOrigin,tag]=useState(initial===14?'Example recovery procedure':'Saved Document AI result')
 const [language,setLanguage]=useState(preset??(initial===14?languages[0]:example)),[text,change]=useState(preset?.example??(initial===14?'':example.example))
 const [translated,setTranslation]=useState<string|null>(null)
 const replay=exampleTranslation(language.code,text)
 const english=language.code==='en-IN'?text:(translated??replay??'')
 const [verdict,setVerdict]=useState<Verdict|null>(null)
 const [pending,process]=useState(''),[error,fail]=useState(''),[notice,tell]=useState('')
 const [file,setFile]=useState<File|null>(null)
 const [key,setKey]=useState(''),[allow,consent]=useState(false)
 const [ready,open]=useState(false)
 const [choices,setChoices]=useState<Decision[]>([])
 const [broken,markBroken]=useState(false)
 const [confirmed,confirm]=useState(false)
 const trial=useTrial()
 const personal=allow&&/^[!-~]{8,512}$/.test(key.trim())
 const access=personal?key:!allow&&!key&&trial?shared:''
 const permitted=!!access
 const checking=assess(ep,english,brief)
 const current=choices.find(d=>d.id===ep.id)
 const left=trainEpisodes.filter(t=>(choices.find(c=>c.id===t.id)?.action??(t.hold?'hold':'keep'))==='hold')
 const live=language.code==='en-IN'?'English':translated?'Live Mayura':replay?'Saved Mayura':'Translation needed'
 const busy=!!pending
 const disallowed=busy||broken
 const isGood=checking.pass&&verdict?.matched!==false&&!file
 function seek(f:number){if(video.current){video.current.pause();video.current.currentTime=(f+.1)/30;setFrame(f)}}
 function invalidate(){confirm(false);setVerdict(null);tell('');fail('')}
 function switchEpisode(id:number){
  invalidate();select(id);fromSpeech('')
  const t=trainEpisodes.find(e=>e.id===id)!
  setFrame(t.picks[0]?.frame??0)
 }
 useEffect(()=>{
  function restore(){
   try{setChoices(readDecisions(sourceKey()));markBroken(false)}
   catch{markBroken(true);fail('Browser review data is unavailable or incompatible. Export any previous work before clearing it.')}
   confirm(false)
  }
  restore()
  if(['#spoken','#studio','#voice'].includes(location.hash))requestAnimationFrame(()=>document.getElementById('spoken')?.scrollIntoView({block:'start'}))
  if(location.hash==='#correction')requestAnimationFrame(()=>document.getElementById('correction')?.scrollIntoView({block:'center'}))
  const listener=(e:StorageEvent)=>{if(e.key===storageKey)restore()}
  addEventListener('storage',listener)
  return ()=>removeEventListener('storage',listener)
 },[])
 function commit(next:Decision[],msg:string){
  try{
   if(!broken&&JSON.stringify(readDecisions(sourceKey()))!==JSON.stringify(choices))throw Error('Review changed in another tab. Reload before saving.')
   const raw=JSON.stringify(wrap(next))
   readDecisions(raw)
   if(next.length)localStorage.setItem(storageKey,raw)
   else localStorage.removeItem(storageKey)
   markBroken(false);setChoices(next);confirm(false);tell(msg);fail('')
  }catch{fail('Cannot save. Check browser storage or reload to pick up changes in another tab.')}
 }
 function decide(action:Decision['action']){
  if(disallowed||action==='keep'&&(!confirmed||!isGood))return
  const reason=action==='keep'?'Operator verified the procedure, transfer order and destination.':
   (checking.reasons[0]??(verdict?.matched===false?'Live evidence needs review.':'Operator withheld this recording.'))
  const next:Decision={id:selected,action,instruction:action==='keep'?checking.instruction:'',
   source:[language.code,origin||live,docOrigin,verdict?'live check':'saved picks'].join(' · ').slice(0,80),reason}
  commit([...choices.filter(d=>d.id!==selected),next].sort((a,b)=>a.id-b.id),
   'Episode '+selected+(action==='keep'?' included in the curated fit.':' withheld from the curated fit.'))
 }
 async function run(label:string,fn:()=>Promise<void>){
  if(!permitted){open(true);window.scrollTo(0,0);fail('Add your Sarvam key and enable live requests.');return}
  process(label);confirm(false);tell('');fail('')
  try{await fn()}catch(e){fail(e instanceof Error?e.message:'Request failed.')}finally{process('')}
 }
 function changeBrief(t:string,origin:string){edit(t);tag(origin);invalidate()}
 function resetPhrase(code:string){
  const l=languages.find(o=>o.code===code)!
  fromSpeech('');setLanguage(l);change(l.example);setTranslation(null);invalidate()
 }
 return <div className="op">
  <header><nav><a href="/" aria-label="Kinetic home"><Brand/></a><span>Operator review</span>
   <div className="row"><a href="/studio">Studio</a><a href="/cloud">Cloud fit</a><a href={choices.length?'/train?review=1':'/train'}>Policy Studio <ArrowUpRight/></a></div>
  </nav></header>
  <main>
   <div className="row heading"><div><small>UR5 &nbsp; / &nbsp; TRAINING SPLIT &nbsp; / &nbsp; 43 EPISODES</small>
   <h1>Review the pick sequence</h1></div>
   <button onClick={()=>open(!ready)} aria-expanded={ready}><SlidersHorizontal/> {personal?'Personal connection':access===shared?'Shared trial · change':'Connect Sarvam'}</button></div>
   {access===shared&&<div className="trial-line"><span><strong>Live trial</strong> · No API key required. {trial?.voice} voice sessions and {trial?.actions} other actions left across all visitors.</span><span>Live buttons send the selected input to Sarvam. Use only permitted material.</span></div>}
   {ready&&<section className="connect">
    <h2>Live Sarvam requests</h2>
    <p>Optional personal access. Entering a key switches off the shared trial. Use your own API key for scans, translations, camera checks, dictation or dubbing. Only the selected input and key pass through Kinetic’s server to Sarvam. Kinetic keeps the key in this tab’s memory. Your provider can retain inputs and charge for use. Use files you have permission to share.</p>
    <div className="row"><input type="password" autoComplete="off" placeholder="Sarvam API key" aria-label="Sarvam API key" value={key} disabled={busy} onChange={e=>setKey(e.target.value)}/>
    <button disabled={busy} onClick={()=>{setKey('');consent(false)}}>Disconnect</button></div>
    <label><input type="checkbox" checked={allow} disabled={busy} onChange={e=>consent(e.target.checked)}/> Enable paid calls when I click a live action</label>
    <p>For a free review, use the saved results, paste English text or try the verified translations.</p>
   </section>}
   {pending&&<div className="notice" role="status">{pending}…</div>}
   {error&&<div className="issue" role="alert">{error}</div>}
   <div className="workbench">
    <div className="column">
     <section className="film">
      <div className="row"><select aria-label="Training episode" disabled={busy} value={selected} onChange={e=>switchEpisode(+e.target.value)}>
       {episodeList.map(e=><option value={e.id} key={e.id}>Episode {e.id} · {choices.find(d=>d.id===e.id)?.action??(e.hold?'flagged':e.kind)}</option>)}
      </select><button onClick={()=>setCamera(camera?0:1)}><Camera/>{camera?'Wrist':'Overhead'} ⇄</button></div>
      <video key={selected+'-'+camera} src={'/assets/field-ur5-'+selected+'-'+camera+'.mp4'} ref={video} muted playsInline controls preload="auto" aria-label="Recorded UR5 pick"
       onLoadedData={()=>seek(frame)} onTimeUpdate={e=>setFrame(Math.min(ep.frames-1,Math.floor(e.currentTarget.currentTime*30)))}/>
      <div className="row"><small>F{frame} / {ep.frames-1}</small>{ep.picks.map((p,i)=><button className="pick" key={i} onClick={()=>seek(p.frame)}><i className={p.color}/>{p.color} · F{p.frame}</button>)}</div>
      <div className="caption"><small>SARVAM 105B &nbsp; / &nbsp; ORIGINAL LABEL</small><h2>{ep.instruction||'No proposed instruction'}</h2>
       <p>{ep.hold||'Saved review supports this instruction.'}</p>
       <a href={'/?station&set=ur5&episode='+ep.id+'&labels'}>Inspect the full trace <ArrowUpRight/></a>
       {checking.previous!==undefined&&<a href={'/?station&set=ur5&episode='+checking.previous+'&labels'}>Earlier clip · {checking.previous} <ArrowUpRight/></a>}
      </div>
     </section>
     <section id="spoken">
      <div className="row"><h2>Review by voice</h2><a href={selected===14?'/review?episode=20#voice':'/review?episode=14#voice'}>{selected===14?'Try the disputed pick':'Try a confirmed recovery'} ↗</a></div>
      <SpokenReview key={selected} episode={selected} reference language={language.code} busy={busy} access={access}
       onDraft={(note,code,source)=>{
        setLanguage(languages.find(l=>l.code===code)!);change(note);fromSpeech(source)
        setTranslation(null);invalidate()
        document.getElementById('correction')?.scrollIntoView({block:'center'})
       }}/>
     </section>
     <section className="decisions">
      <div className="row"><h2>Training selection</h2><b>{43-left.length} / 43</b></div>
      <p>{left.length} on hold · 10 validation episodes locked. The model learns from motion. The corrected text travels with the exported data.</p>
      {choices.map(c=><div className="row saved" key={c.id}><button disabled={busy} onClick={()=>switchEpisode(c.id)}>Episode {c.id} · {c.action}</button>
       <button disabled={busy} onClick={()=>commit(choices.filter(d=>d.id!==c.id),'Restored the original selection.')}><Undo2/> Undo</button></div>)}
      {choices.length>0&&<div className="row"><button onClick={()=>saveFile(wrap(choices),'kinetic-review.json')}><Download/> Review</button>
       <a className="primary" href="/train?review=1">Train with review <ChevronRight/></a></div>}
      {broken&&<button onClick={()=>{if(window.confirm('Clear incompatible review decisions in this browser?'))commit([],'Local decisions cleared.')}}>Clear incompatible review</button>}
     </section>
    </div>
    <div className="column">
     <section>
      <div className="row"><h2><FileText/> 1. Check the procedure</h2><a href="/kinetic-ur5-brief.pdf" target="_blank" rel="noreferrer">Example PDF <ArrowUpRight/></a></div>
      <p>{docOrigin} · {checking.sop.steps.length} steps</p>
      {[14,20].includes(selected)&&!file&&<button disabled={busy} onClick={()=>changeBrief(
       selected===20?sample.text:'Place the blue cube in the storage box. Return the red cylinder to the storage box. Leave all other objects outside the box.',
       selected===20?'Saved Document AI result':'Example recovery procedure'
      )}>Load example procedure for episode {selected}</button>}
      <ol>{checking.sop.quotes.map((q,i)=><li key={i}>{q.replace(/^\d+\s+/,'')}</li>)}</ol>
      {checking.sop.rejected.length>0&&<div className="issue">Unrecognized lines {checking.sop.rejected.slice(0,4).map((q,i)=><div key={i}>{q}</div>)}</div>}
      <details><summary><Upload/> Use another procedure or edit text</summary>
       <p>{uploadHelp}</p>
       <input type="file" disabled={busy} accept=".pdf,.jpg,.jpeg,.png" aria-label="Procedure document" onChange={e=>{setFile(e.target.files?.[0]??null);e.target.value="";invalidate()}}/>
       {file&&<div className="row"><p>{file.name} · Scan before saving</p><button disabled={busy} onClick={()=>{setFile(null);invalidate()}}>Cancel scan</button></div>}
       {file&&<button disabled={busy} onClick={()=>void run('Reading the procedure',async()=>{
        if(file.size>2800000)throw Error('Select a file under 2.8 MB.')
        const result=await request<{text:string,pages:number}>(access,{kind:'document',filename:file.name,data:await encode(file)})
        changeBrief(result.text,'Live Document AI');setFile(null)
       })}>Read with Document AI</button>}
       <p>Check the full text for missed rules. This workflow checks transfer order, return evidence and a box destination. It cannot verify physical safety or final placement.</p>
       <textarea rows={7} disabled={busy} aria-label="Procedure text" value={brief} maxLength={16000} onChange={e=>changeBrief(e.target.value,'Edited procedure')}/>
       <button disabled={busy} onClick={()=>{setFile(null);changeBrief(sample.text,'Saved Document AI result')}}>Restore example</button>
      </details>
     </section>
     <section>
      <h2><Languages/> 2. Correct the label</h2>
      <div className="row language"><select aria-label="Operator language" value={language.code} disabled={busy} onChange={e=>resetPhrase(e.target.value)}>
        {languages.map(l=><option value={l.code} key={l.code}>{l.name}{l.code!=='en-IN'?' · '+l.native:''}</option>)}</select>
        <button disabled={busy} onClick={()=>resetPhrase(language.code)}>Load example</button></div>
      <textarea id="correction" lang={language.code} aria-label="Operator correction" maxLength={240} disabled={busy} rows={3} value={text}
       onChange={e=>{fromSpeech('');change(e.target.value);setTranslation(null);invalidate()}}/>
      <div className="row"><small>{origin?origin+' · ':''}{live}</small>
       {language.code!=='en-IN'&&<button disabled={busy||!text.trim()} onClick={()=>void run('Translating with Mayura',async()=>{
        setTranslation((await request<{text:string}>(access,{kind:'translate',language:language.code,text})).text);setVerdict(null)
       })}>Translate live</button>}</div>
      {english&&language.code!=='en-IN'&&<p className="gloss">{english}</p>}
      <details><summary><BookOpen/> Supported instructions</summary><p>Use “Place the red cylinder in the box.” or “Return the blue cube to the box.” Combine them in the order seen at the wrist. Each language starts with an example for episode 20. Edits in Indian languages require live translation.</p></details>
     </section>
     <section>
      <h2>3. Decide what enters training</h2>
      <div className={isGood?'notice':'issue'}>
       <b>{isGood?'Pick order matches · box specified':'Review required'}</b>
       {file&&<p>Scan or deselect the new file to continue.</p>}
       {checking.reasons.map(t=><p key={t}>{t}</p>)}
       {checking.pass&&<p>{checking.instruction}</p>}
       {verdict&&<p>Live Clef · {verdict.observed.join(' → ')}. Prism · {verdict.choice} ({(100*verdict.confidence).toFixed(1)}% support). {verdict.calls} requests. 105B suggested “{verdict.proposal||'no action'}”</p>}
      </div>
      <p>Checks use saved wrist observations and a fixed rule for other objects. A live check sends the reference wrist crops and normalized correction to Clef, 105B and Prism.</p>
      <button disabled={!checking.pass||busy||!!file} onClick={()=>void run('Rechecking picks with Sarvam',async()=>{
       setVerdict(await request<Verdict>(access,{kind:'recheck',episode:selected,instruction:checking.instruction}))
      })}>Recheck live</button>
      <label><input type="checkbox" disabled={!isGood||disallowed} checked={confirmed} onChange={e=>confirm(e.target.checked)}/> I checked the footage, procedure and corrected label</label>
      <div className="row"><button disabled={disallowed} onClick={()=>decide('hold')}>Hold episode</button>
       <button className="primary" disabled={!isGood||!confirmed||disallowed} onClick={()=>decide('keep')}><Check/> Save and include</button></div>
      {notice&&<p role="status" className="notice">{notice}</p>}
      {current&&<a className="next" href="/train?review=1">Train with my review <ArrowUpRight/></a>}
      <p>Only saved decisions and normalized labels stay in this browser. Downloads include those labels. All other objects must stay outside the box.</p>
     </section>
    </div>
   </div>
   <footer>UR5 data from <a href="https://huggingface.co/datasets/EvntCN/ur5-pickplace-2obj">EvntCN</a> · CC BY 4.0 · Example procedure by Kinetic · For offline evaluation only</footer>
  </main>
 </div>
}
