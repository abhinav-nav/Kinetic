import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowRight,Check,ChevronLeft,ChevronRight} from 'lucide-react'
import {Trace} from './StudioFit.tsx'
import {request,encode,type Access} from './operatorClient.ts'
import {languages} from './operatorLanguages.ts'
import {assess,trainEpisodes} from './operatorRules.ts'
import SpokenReview,{type VoiceConfig} from './SpokenReview.tsx'
import type {FileMap} from './projectEvidence.ts'
import {assetKey,type Project,type Dataset,type Decision,type Episode,type Asset} from './studioProject.ts'
import type {Pack} from './field.ts'

export function useURL(file?:File){
 const [url,set]=useState('')
 useEffect(()=>{
  const u=file?URL.createObjectURL(file):''
  set(u)
  return ()=>{if(u)URL.revokeObjectURL(u)}
 },[file])
 return url
}
function Numeric({ep,d,at,jump}:{ep:Episode,d:Dataset,at:number,jump:(n:number)=>void}){
 const [axis,choose]=useState(0)
 const action=axis>=d.states.length,index=action?axis-d.states.length:axis
 const vals=(action?ep.action:ep.state).map(v=>v[index])
 let repeated=0,longest=0
 for(let i=1;i<ep.action.length;i++){
  repeated=ep.action[i].every((x,j)=>x===ep.action[i-1][j])?repeated+1:0
  longest=Math.max(longest,repeated)
 }
 return <>
  <div className="row spread"><select aria-label="Telemetry channel" value={axis} onChange={e=>choose(+e.target.value)}>
   {[...d.states,...d.actions].map((m,i)=><option value={i} key={i}>{i<d.states.length?'State':'Action'} · {m}</option>)}</select>
   <code>{vals[at]?.toFixed(4)}</code></div>
  <Trace series={[{data:vals,color:'#08724e'}]} at={at} jump={jump}/>
  <small>{ep.state.length} frames · {d.fps} Hz · longest unchanged command {((longest+1)/d.fps).toFixed(2)} s. Check intended pauses before trimming.</small>
 </>
}
type Props={p:Project,d:Dataset,pack?:Pack,files:FileMap,id:number,pick:(id:number)=>boolean,update:(p:Project)=>void,
 onDraftChange:(pending:boolean)=>void,discard:()=>void,
 access:Access,voice:VoiceConfig,settings:()=>void,train:()=>void}
type CheckResult={matched:boolean,proposal:string,observed:string[],confidence:number,calls:number,choice:string}
// Keep navigation mounted across episodes. Only the evidence and decision editor
// should reset when a reviewer steps through recordings with the keyboard.
export function StudioReview(props:Props){
 const {p,d,pack,id,pick,access,voice,settings}=props
 const [busy,setBusy]=useState(false)
 const picker=useRef<HTMLSelectElement>(null)
 const audit=!!pack&&p.source.kind==='ur5'
 const i=d.episodes.findIndex(e=>e.id===id),ep=d.episodes[i]
 const status=(e:Episode)=>e.split==='validation'?'Validation':p.decisions.find(v=>v.id===e.id)?.action??(p.source.kind==='media'?'Review only':'Train')
 function move(index:number){
  if(pick(d.episodes[index].id)&&(index===0||index===d.episodes.length-1))
   picker.current?.focus({preventScroll:true})
 }
 return <>
  {audit&&<details className="audit"><summary>Recorded UR5 audit · {p.decisions.filter(d=>d.action==='hold').length} training holds</summary>
   <p>The reference project starts with eight holds from a saved review. Edit a decision to change which demonstrations train the curated policy. All training episodes enter the unfiltered policy.</p>
   <div className="row">{p.decisions.filter(e=>e.action==='hold').map(e=><button key={e.id} disabled={busy} onClick={()=>pick(e.id)}>E{e.id} · {e.reason}</button>)}</div>
  </details>}
  <div className="row spread"><h1>Episode review</h1><button onClick={settings}>{p.source.kind==='media'?'Review only · ':''}{access||voice.token?'Live access':'Connections'} <ArrowRight size={14}/></button></div>
  <div className="row toolbar">
   <div className="episodePicker">
    <button aria-label="Previous episode" disabled={busy||!i} onClick={()=>move(i-1)}><ChevronLeft size={16}/></button>
    <select aria-label="Review episode" ref={picker} disabled={busy} value={id} onChange={e=>pick(+e.target.value)}>
     {d.episodes.map((e,k)=><option key={e.id} value={e.id}>{e.label.length>18?(k+1)+' / '+d.episodes.length+' · ':'Episode '}{e.label} · {status(e)}</option>)}
    </select>
    <button aria-label="Next episode" disabled={busy||i===d.episodes.length-1} onClick={()=>move(i+1)}><ChevronRight size={16}/></button>
   </div>
   <small aria-live="polite" aria-atomic="true">
    <b>{i+1} of {d.episodes.length} · {status(ep)}</b> · {p.profile.robot||'Custom robot'} · {ep.group}
    {ep.label!==ep.group&&<span> · {ep.label}</span>}
   </small>
   {audit&&trainEpisodes.some(e=>e.id===id)&&<button disabled={busy} onClick={()=>pick(id===14?20:14)}>{id===14?'Disputed pick · 20':'Recovery · 14'}</button>}
  </div>
  <EpisodeEvidence key={id} {...props} ep={ep} onBusyChange={setBusy}/>
 </>
}
function EpisodeEvidence({p,d,pack,files,id,update,onDraftChange,discard,access,voice,train,ep,onBusyChange}:Props&{ep:Episode,onBusyChange:(busy:boolean)=>void}){
 const profile=p.profile
 const source=ep.task||profile.task
 const locked=ep.split==='validation',prior=p.decisions.find(x=>x.id===id)
 const ref=pack&&p.source.kind==='ur5'?trainEpisodes.find(e=>e.id===id):undefined
 const so=!!pack&&p.source.kind==='so101'
 const assets=p.assets.filter(a=>a.id===id&&files.has(assetKey(a)))
 const cams=assets.filter(a=>a.kind==='camera'),docs=assets.filter(a=>a.kind==='document'||a.kind==='notes'),notes=assets.filter(a=>a.kind==='audio')
 const [camera,select]=useState(ref?1:0),[docIndex,selectDoc]=useState(0),[audio,chooseAudio]=useState(0)
 const [frame,setFrame]=useState(ref?.picks[0]?.frame??0),vid=useRef<HTMLVideoElement>(null)
 const cam=pack?.episodes.find(e=>e.id===id)?.cameras[camera]
 const custom=cams[camera-(pack?.cameras.length??0)]
 const url=useURL(custom&&files.get(assetKey(custom)))
 const src=cam?'/assets/'+cam.file:url
 const offset=custom?.offset??0
 const [value,type]=useState(prior?.evidence.startsWith('Recorded UR5 audit')?'':prior?.operator??''),[language,setLanguage]=useState<string>(prior?.language??profile.language)
 const exampleProcedure=ref&&id===14?'Place the blue cube in the storage box. Return the red cylinder to the storage box. Leave all other objects outside the box.':
  ref&&(id===20||id===50)?'Place the red cylinder and then the blue cube in the storage box. Leave all other objects outside the box.':''
 const [translation,setTranslation]=useState(prior?.action==='relabel'&&prior.language!=='en-IN'&&prior.instruction!==prior.operator?prior.instruction:'')
 const [excerpt,cite]=useState(prior?.excerpt||exampleProcedure),[docText,read]=useState('')
 const [reason,reasoning]=useState(prior?.reason||profile.reasons.split(',')[0]?.trim()||'')
 const [checked,confirm]=useState(false),[evidence,describe]=useState(prior?.evidence.startsWith('Recorded UR5 audit')?'':prior?.evidence??'')
 const [pending,wait]=useState(''),[notice,tell]=useState(''),[error,warn]=useState(''),[verdict,verified]=useState<CheckResult>()
 const [note,from]=useState(''),[action,setAction]=useState<Decision['action']>(prior?.action??(ref?'relabel':'keep'))
 // Compare editable fields only. Inspecting cameras or scrubbing frames is read-only.
 const fields=JSON.stringify([action,value,language,translation,reason,evidence,excerpt])
 const [applied,setApplied]=useState(fields)
 const draft=fields!==applied
 useLayoutEffect(()=>onDraftChange(draft),[draft,onDraftChange])
 const busy=!!pending
 useLayoutEffect(()=>onBusyChange(busy),[busy,onBusyChange])
 const label=action==='keep'?source.trim():(translation||value).trim()
 const rule=ref&&assess(ref,language==='en-IN'||translation||action==='keep'?label:'',excerpt)
 const hasRows=ep.times.length>0
 const doc=docs[docIndex],docFile=doc&&files.get(assetKey(doc))
 const docURL=useURL(docFile)
 const attachedAudio=notes[audio]&&files.get(assetKey(notes[audio]))
 const seek=(n:number)=>{
  n=Math.min(Math.max(n,0),ep.times.length-1)
  setFrame(n)
  if(vid.current&&hasRows){vid.current.pause();vid.current.currentTime=Math.max(0,ep.times[n]-ep.times[0]+offset)}
 }
 function reset(){confirm(false);warn('');tell('');verified(undefined)}
 function text(next:string,lang=language,fromSource=''){
  type(next);setTranslation('');setLanguage(lang);reset();from(fromSource);setAction('relabel')
 }
 async function call(message:string,fn:()=>Promise<void>){
  reset();wait(message)
  try{await fn()}catch(e){warn(e instanceof Error?e.message:'Unable to finish the request.')}finally{wait('')}
 }
 function save(){
  if(!checked||busy||locked)return
  if(p.assets.some(a=>a.id===id&&!files.has(assetKey(a))))return warn('Reconnect or remove the missing evidence in Data before changing this decision.')
  const instruction=action==='hold'?value.trim()||source||reason:rule?.instruction||label
  if(!instruction||action==='hold'&&!reason.trim())return warn('Provide a label or a reason for the hold.')
  if(action!=='hold'&&(rule&&!rule.pass||verdict?.matched===false))return warn('Review the camera check or hold this demonstration.')
  if(hasRows&&d.episodes.length>1&&action==='hold'&&p.split.train.every(k=>k===id||p.decisions.some(v=>v.id===k&&v.action==='hold')))
   return warn('Keep at least one other training demonstration before holding this one.')
  const edit:Decision={id,action,instruction,operator:action==='keep'?source:value.trim()||reason,language:(action==='keep'?profile.language:language) as Decision['language'],excerpt,reason:action==='hold'?reason:'',
   evidence:evidence.trim()||[hasRows?'Frame '+frame:'Media review',custom?.name??(cam&&pack?.cameras[camera]),note,verdict&&'Live camera check '+verdict.choice].filter(Boolean).join(' · ')}
  update({...p,decisions:[...p.decisions.filter(x=>x.id!==id),edit].sort((a,b)=>a.id-b.id)})
  setApplied(fields)
  tell('Decision applied to this project. Save the project to retain it after closing the tab.');confirm(false)
 }
 function openAsset(a:Asset){return a.name+' · '+a.file}
 return <>
  <div className="reviewColumns">
   <div className="stack sticky">
    <section className="panel stack">
     <div className="row spread"><h2>Recording</h2>
      <div className="row">{[...pack?.cameras??[],...cams.map(c=>c.name)].map((name,k)=><button key={k} aria-pressed={k===camera} onClick={()=>{reset();select(k)}}>{name}</button>)}</div>
     </div>
     {src?<video className="camera" key={src} src={src} muted playsInline controls preload="metadata" ref={vid} onLoadedMetadata={()=>{if(hasRows)seek(frame)}} onTimeUpdate={e=>{
      const t=e.currentTarget.currentTime-offset
      if(hasRows){
       const stamp=t+ep.times[0]
       let lo=0,hi=ep.times.length-1
       while(lo<hi){const mid=(lo+hi)>>1;if(ep.times[mid]<stamp)lo=mid+1;else hi=mid}
       setFrame(lo>0&&stamp-ep.times[lo-1]<ep.times[lo]-stamp?lo-1:lo)
      }
     }}/>:<p>No camera connected. Attach a recording in Data or review the available evidence manually.</p>}
     {hasRows&&<>
      <div className="row"><code>F{frame}</code><input aria-label="Review frame" type="range" min={0} max={ep.times.length-1} value={frame} onChange={e=>seek(+e.target.value)}/><code>{ep.times[frame]?.toFixed(2)} s</code></div>
      {ref&&<div className="row">{ref.picks.map((g,j)=><button key={j} onClick={()=>{select(1);seek(g.frame)}}>F{g.frame} · {g.color} grip</button>)}</div>}
      <Numeric ep={ep} d={d} at={frame} jump={seek}/>
     </>}
     {attachedAudio&&<LinkedAudio file={attachedAudio}/>}
     {pack&&<small>Derived from <a target="_blank" rel="noreferrer" href={'https://huggingface.co/datasets/'+pack.repo+'/tree/'+pack.revision}>{pack.repo}</a> · CC BY 4.0</small>}
    </section>
    <section className="panel stack"><small>Original instruction</small><h3>{source||'No task label supplied'}</h3><p>{profile.task&&profile.task!==source&&'Project task · '+profile.task}</p>
     <small>{profile.evidence}</small>
     {profile.objects&&<p>{profile.verbs} · {profile.objects} → {profile.destinations}</p>}
    </section>
   </div>
   <div className="stack">
    {locked?<section className="panel"><h2>Validation is locked</h2><p>Inspect this recording without changing its label or membership.</p></section>:<>
     {profile.steps.map(step=>{
      if(step==='Recovery review')return <section className="panel stack" key={step}>
       <small>Evidence · {ref?'recorded camera analysis':so&&id===0?'first pick':'manual review'}</small>
       {ref?<><h2>{!ref.picks.length?'Check the recording':ref.kind==='recovery'||ref.hold==='Unsupported return wording'?'Review the return':'Check pick order'}</h2>
        <p>{id===14?'Earlier red grip in episode 13, followed by displacement. Episode 14 picks blue first, then red.':id===20||id===50?'Red moved, but the earlier clip does not confirm a red grip. “Return” is unsupported.':ref.hold||ref.instruction}</p>
        {ref.comparison&&<details><summary>Previous clip · {ref.comparison.first}</summary><video controls muted playsInline preload="none" className="camera" src={'/assets/field-ur5-'+ref.comparison.first+'-1.mp4'+(id===14?'#t=3.7':'')}/></details>}
        {ref.instruction&&<button onClick={()=>text(id===20||id===50?'Place the red cylinder and then the blue cube in the storage box.':ref.instruction,'en-IN','Saved reference')}>{id===14||id===20||id===50?'Use saved correction':'Inspect proposed label'}</button>}
       </>:<p>{so&&id===0?'First pick into the clear box on the right. Confirm against the camera.':'Check the recording and the task. No automated object or recovery classification is applied.'}</p>}
      </section>
      if(step==='Speech')return <section key={step} className="panel"><h2>Spoken review</h2>
       {notes.length>1&&<select aria-label="Attached audio" value={audio} onChange={e=>{chooseAudio(+e.target.value);reset()}}>{notes.map((a,j)=><option value={j} key={j}>{openAsset(a)}</option>)}</select>}
       <SpokenReview episode={id} reference={!!ref} so101={so} voiceFirst={!!pack} note={attachedAudio} language={language} access={access} connection={voice} busy={busy} onDraft={text}/>
      </section>
      if(step==='Procedure')return <details key={step} className="panel" open={!!doc}><summary>Procedure evidence{exampleProcedure&&excerpt===exampleProcedure?' · example loaded':''}</summary>
       <div className="stack"><p>Attach a PDF, photo or text file in Data. Only the selected PDF or image goes to Document AI when requested.</p>
       {doc&&<><select aria-label="Select procedure" value={docIndex} onChange={e=>{selectDoc(+e.target.value);read('');cite('');reset()}}>{docs.map((a,j)=><option key={j} value={j}>{openAsset(a)}</option>)}</select>
        {docFile&&docURL&&<div className="row"><a href={docURL} download={docFile.name}>Save original</a>
         <button disabled={busy||doc.kind!=='notes'&&!access} onClick={()=>void call('Reading procedure',async()=>{
          if(docFile.size>2800000)throw Error('Use a file smaller than 2.8 MB.')
          read(doc.kind==='notes'?await docFile.text():(await request<{text:string}>(access,{kind:'document',filename:docFile.name,data:await encode(docFile)})).text)
         })}>{doc.kind==='notes'?'Read local text':'Read with Document AI'}</button></div>}
        {docText&&<div className="lines">{docText.split(/\r?\n/).filter(s=>s.trim()).map((s,j)=><button key={j} onClick={()=>{reset();cite(s.slice(0,1200))}}>{s}</button>)}</div>}
       </>}
       <label>{exampleProcedure?'Procedure excerpt · prefilled example':'Procedure excerpt'}<textarea value={excerpt} maxLength={1200} onChange={e=>{cite(e.target.value);reset()}}/></label></div>
      </details>
      if(step==='Translation')return <section key={step} className="panel stack">
       <label>Operator language<select disabled={busy} value={language} onChange={e=>text(value,e.target.value)}>{languages.map(l=><option key={l.code} value={l.code}>{l.name} · {l.native}</option>)}</select></label>
       <label>Operator correction<textarea maxLength={240} value={value} disabled={busy} onChange={e=>text(e.target.value)}/></label>
       {note&&<small>{note} draft · verify before confirming</small>}
       {language!=='en-IN'&&<><button disabled={!access||!value||busy} onClick={()=>void call('Translating correction',async()=>{
        setTranslation((await request<{text:string}>(access,{kind:'translate',text:value,language})).text)
       })}>Translate with Mayura</button>
       <label>English draft · editable<textarea value={translation} maxLength={640} onChange={e=>{setTranslation(e.target.value);reset()}}/></label></>}
      </section>
      return <section key={step} className="panel stack"><h2>Evidence check</h2>
       <p>{rule?rule.pass?'Pick order and return wording match the saved evidence.':rule.reasons.join(' '):'Verify the named objects, destination and action against the original recording.'}</p>
       {rule&&<><button disabled={busy||!access||!rule.pass} onClick={()=>void call('Checking reference crops',async()=>{
        verified(await request<CheckResult>(access,{kind:'recheck',episode:id,instruction:rule.instruction}))
       })}>Check reference frames live</button><small>Shares selected reference wrist crops and English label with Sarvam. One action can include multiple model requests.</small>
       {verdict&&<p>Live Clef · {verdict.observed.join(' → ')}. Prism · {verdict.choice} ({(verdict.confidence*100).toFixed(1)}%). Model proposal · {verdict.proposal}. {verdict.calls} calls.</p>}</>}
      </section>
     })}
     <section className="panel stack"><h2 tabIndex={-1} id="review-decision">Reviewer decision</h2>
      <div className="row">{(['keep','relabel','hold'] as const).map(k=><button key={k} aria-pressed={k===action} disabled={busy} onClick={()=>{setAction(k);reset()}}>{k==='keep'?'Keep':k==='relabel'?'Relabel':'Hold'}</button>)}</div>
      {!profile.steps.includes('Translation')&&<label>Operator correction<textarea value={value} maxLength={240} onChange={e=>text(e.target.value)}/></label>}
      {action==='hold'?<label>Reason<input list="hold-reasons" value={reason} maxLength={256} onChange={e=>{reasoning(e.target.value);reset()}}/><datalist id="hold-reasons">{profile.reasons.split(',').map((s,i)=><option key={i}>{s.trim()}</option>)}</datalist></label>:<p>{label||'Enter a correction or choose Hold.'}</p>}
      <label>Evidence note<input placeholder="Frame or observation" value={evidence} maxLength={512} onChange={e=>{describe(e.target.value);reset()}}/></label>
      <label className="check"><input type="checkbox" disabled={busy} checked={checked} onChange={e=>confirm(e.target.checked)}/>I checked this decision against the available evidence.</label>
      {p.assets.some(a=>a.id===id&&!files.has(assetKey(a)))&&<p className="warn">Evidence files need to be reconnected in Data before editing this decision.</p>}
      <div className="row"><button className="primary" disabled={!checked||busy} onClick={save}><Check size={15}/> Apply decision</button>
       {draft?<button disabled={busy} onClick={discard}>Discard draft</button>:prior&&<button onClick={()=>{update({...p,decisions:p.decisions.filter(d=>d.id!==id)});discard()}}>Remove decision</button>}
       {hasRows&&<button onClick={train}>Train & compare <ArrowRight size={14}/></button>}</div>
      {notice&&<p role="status">{notice}</p>}
     </section>
    </>}
    {(error||busy)&&<p role="alert" className="warn">{error||pending+'…'}</p>}
   </div>
  </div>
 </>
}
function LinkedAudio({file}:{file:File}){
 const src=useURL(file)
 return src?<audio controls src={src} aria-label="Attached audio"/>:null
}
