import SpokenReview from './SpokenReview.tsx'
import {cameraReference} from './cloudEvidence.ts'
import CloudRecording from './CloudRecording.tsx'
import {useState} from 'react'
import {languages} from './operatorLanguages.ts'
import {useTrial} from './useTrial.ts'
import {encode,request,shared,type Access} from './operatorClient.ts'

type Edit={id:number,action:'keep'|'hold',instruction:string,language:string,operator:string,excerpt:string}
export type Review={snapshot:string,decisions:Edit[]}
export type ReviewIndex=Review&{training:{id:number,frames:number,task:string}[]}
type Props={index:ReviewIndex,busy:boolean,onFit:(review:Review)=>void,zip:boolean,file:File|null}
const clean=(text:string)=>text.trim().replace(/[\r\n\t]+/g,' ')

export default function CloudReview({index,busy,onFit,zip,file}:Props){
 const [id,pick]=useState(index.training[0].id)
 const [edits,save]=useState(index.decisions)
 const [lang,setLang]=useState('en-IN'),[text,type]=useState(''),[translation,set]=useState('')
 const [key,auth]=useState(''),[pending,wait]=useState(false),[error,warn]=useState('')
 const [excerpt,cite]=useState(''),[ocr,show]=useState(''),[doc,choose]=useState<File|null>(null)
 const [agree,verify]=useState(false)
 const selected=index.training.find(r=>r.id===id)!
 const disabled=busy||pending
 const trial=useTrial()
 const [opt,chooseTrial]=useState(false)
 const access:Access=opt?trial?shared:'':key
 const allow=access===shared||!!access&&/^[!-~]{8,512}$/.test(key.trim())
 const changed=JSON.stringify(edits)!==JSON.stringify(index.decisions)
 const holds=edits.filter(d=>d.action==='hold')
 const disabledFit=disabled||!changed||holds.length>=index.training.length||zip&&!file
 function reset(){verify(false);warn('')}
 async function call(f:()=>Promise<void>){
  wait(true);reset()
  try{await f()}catch(e){warn(e instanceof Error?e.message:'Live request failed.')}finally{wait(false)}
 }
 function stage(action:'keep'|'hold'){
  if(!agree||disabled||!clean(text))return
  const next=edits.filter(x=>x.id!==id)
  if(next.length>=20)return warn('Review up to 20 episodes per run.')
  next.push({id,operator:clean(text),instruction:clean(translation)||clean(text),action,language:lang,excerpt:clean(excerpt)})
  save(next.sort((a,b)=>a.id-b.id));type('');set('');cite('');reset()
 }
 return <details className="cf-review">
   <summary>Review training episodes and refit</summary>
   <p>Correct a task in your language or hold a demonstration from the next curated fit. Check the footage before confirming. Only the telemetry and listed edits go to the training worker.</p>
   {trial&&!key&&<label><input type="checkbox" disabled={disabled} checked={opt} onChange={e=>chooseTrial(e.target.checked)}/> Use shared Sarvam for selected audio, corrections or documents. I have permission to send them · {trial.voice} voice and {trial.actions} other actions left.</label>}
   <div className="review-inputs">
    <div>
     <label>Training episode<select disabled={disabled} value={id} onChange={e=>{pick(+e.target.value);type('');set('');cite('');reset()}}>
      {index.training.map(ep=><option key={ep.id} value={ep.id}>Episode {ep.id} · {ep.frames} frames</option>)}
     </select></label>
     <p>Source label · {selected.task}</p>
     <CloudRecording key={id} id={id} frames={selected.frames} snapshot={index.snapshot} disabled={disabled} onChange={reset}/>
     <label>Operator language<select disabled={disabled} value={lang} onChange={e=>{setLang(e.target.value);set('');reset()}}>
      {languages.map(l=><option key={l.code} value={l.code}>{l.name} · {l.native}</option>)}
     </select></label>
     <label>Correction or reason to hold<textarea rows={3} lang={lang} maxLength={240} value={text} disabled={disabled} onChange={e=>{type(e.target.value);set('');reset()}}/></label>
     {lang!=='en-IN'&&<><button disabled={!allow||!clean(text)||disabled} onClick={()=>void call(async()=>{
      set((await request<{text:string}>(access,{kind:'translate',language:lang,text:clean(text)})).text)
     })}>Translate with Mayura</button><p>{translation||'You can save the original language or translate it with your own Sarvam key.'}</p></>}
    </div>
    <div>
     <details><summary>Review by voice or dub a note</summary>
      <SpokenReview key={id} episode={id} reference={!!cameraReference(index.snapshot,id,selected.frames)} language={lang} access={allow?access:''} busy={disabled}
       onDraft={(note,code)=>{setLang(code);type(note);set('');reset()}}/>
     </details>
     <label>Procedure excerpt · optional<textarea rows={3} value={excerpt} maxLength={360} disabled={disabled} onChange={e=>{cite(e.target.value);reset()}}/></label>
     <details><summary>Connect Sarvam or read a procedure</summary>
      <p>Live buttons send the chosen file, audio or correction and your key through Kinetic to Sarvam, which may retain inputs and bill you. Use only authorized documents. Disconnect to clear your key.</p>
      <input aria-label="Sarvam key" type="password" autoComplete="off" disabled={disabled||opt} value={key} placeholder="Sarvam API key" onChange={e=>auth(e.target.value)}/>
      {key&&<button disabled={disabled} onClick={()=>auth('')}>Disconnect</button>}
      <p>English PDF up to 4 pages, PNG or JPEG · 2.8 MB</p>
      <input aria-label="Procedure file" type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={disabled} onChange={e=>{choose(e.target.files?.[0]??null);show('');cite('');reset()}}/>
      <button disabled={disabled||!allow||!doc} onClick={()=>void call(async()=>{
       if(!doc||doc.size>2800000)throw Error('Choose a file under 2.8 MB.')
       const result=await request<{text:string}>(access,{kind:'document',filename:doc.name,data:await encode(doc)})
       show(result.text)
      })}>Read with Document AI</button>
      {ocr&&<><p>Choose a line to cite, then check it against the original document.</p>
       <div className="ocr-lines">{ocr.split(/\n/).filter(s=>s.trim()).map((line,i)=><button key={i} disabled={disabled} onClick={()=>{reset();if(clean(line).length>360){cite('');warn('This line exceeds 360 characters. Copy a complete, shorter instruction into the excerpt.')}else cite(clean(line))}}>{line}</button>)}</div></>}
     </details>
     <label className="review-consent"><input type="checkbox" checked={agree} disabled={disabled} onChange={e=>verify(e.target.checked)}/> I checked this decision against my recording.</label>
     <div className="cf-row"><button disabled={disabled||!agree||!clean(text)} onClick={()=>stage('hold')}>Hold episode</button>
      <button disabled={disabled||!agree||!clean(text)} onClick={()=>stage('keep')}>Keep and relabel</button></div>
    </div>
   </div>
   {error&&<p role="alert" className="cf-error">{error}</p>}
   {edits.map(d=><div className="cf-row edit" key={d.id}><span>Ep {d.id} · {d.action} · {d.language} · {d.instruction}{d.excerpt&&' — '+d.excerpt}</span>
    <button className="cf-link" disabled={disabled} onClick={()=>save(edits.filter(x=>x.id!==d.id))}>Remove</button></div>)}
   <p>{index.training.length-holds.length} training episodes remain. Only holds change the numeric fit. Refit sends the same {zip?'ZIP':'pinned public dataset ID'} and the listed edits to the worker. The download includes original notes, translations and excerpts. Review them before sharing.</p>
   {zip&&<p>{file?'Selected ZIP · '+file.name:'Select the same ZIP above to refit.'}</p>}
   <button className="cf-primary" disabled={disabledFit} onClick={()=>onFit({snapshot:index.snapshot,decisions:edits})}>
    {busy?'Training…':!edits.length&&changed?'Refit without decisions':'Refit with decisions'}</button>
 </details>
}
