import {useState,useRef,useEffect} from 'react'
import {Mic,Square,Radio,Subtitles} from 'lucide-react'
import {request,encode,shared,type Access} from './operatorClient.ts'
import {voiceNote} from './reviewAudio.ts'
import {languages} from './operatorLanguages.ts'
import {proposedDraft} from './spokenDraft.ts'
import dict20 from '../operator/dictate20.json'
import dict14 from '../operator/dictate14.json'
import examples from '../operator/voice-tests.json'
import './review-tools.css'

type Props={episode:number,reference:boolean,language:string,access:Access,connection?:VoiceConfig,so101?:boolean,note?:File,voiceFirst?:boolean,busy:boolean,onDraft:(text:string,lang:string,source:string)=>void}
type Turn={question:string,answer:string,audio?:string}
type Transcript={text:string,transcript:string,degraded:string|null}
type Dub={progress:number,srt?:string,media?:string}
const tabs=['Dictate','Voice Agents','Content Studio']
const icon=[Mic,Radio,Subtitles]
export const emptyVoice={org_id:'',workspace_id:'',app_id:'',version:'1',token:''}
export type VoiceConfig=typeof emptyVoice
export const fields={org_id:'Organization ID',workspace_id:'Workspace ID',app_id:'Agent ID',version:'Committed version',token:'Voice Agents API key'}
const playable=(media:string)=>'data:audio/wav;base64,'+media

export default function SpokenReview({episode,reference,language,access,connection,so101,note,voiceFirst,busy,onDraft}:Props){
 const example=reference&&(episode===14||episode===20)?episode:null
 const [tab,panel]=useState(location.hash==='#studio'&&reference?2:voiceFirst||location.hash==='#voice'?1:0)
 const [sound,load]=useState<File|null>(null),[preview,playback]=useState('')
 const [listening,listen]=useState(false),[pending,wait]=useState(''),[error,fail]=useState('')
 const [dictation,setDictation]=useState<Transcript|null>(null)
 const [own,setup]=useState(emptyVoice),[question,write]=useState(example?examples[example].question:'')
 const [turn,reply]=useState<Turn|null>(null),[target,translate]=useState('hi-IN')
 const [job,start]=useState(''),[dub,render]=useState<Dub|null>(null)
 const [applied,saved]=useState('')
 const [native,speak]=useState(language)
 const rec=useRef<MediaRecorder|null>(null),alive=useRef(true)
 const voice=connection??own
 const useShared=access===shared&&!voice.token
 const sampleVoice=example?'/operator/question'+example+'.wav':so101&&episode===0?'/operator/question-so101.wav':''
 const [seconds,tick]=useState(0)
 useEffect(()=>{
  if(!pending)return
  tick(0)
  const timer=setInterval(()=>tick(n=>n+1),1000)
  return ()=>clearInterval(timer)
 },[pending])
 const lock=busy||!!pending||listening
 const canCall=Object.values(voice).every(v=>!!v.trim())&&Number.isInteger(+voice.version)&&+voice.version>0
 const sample=example===20?dict20:example===14?dict14:null
 const read=dictation??(!sound&&!error?sample:null)
 const show=turn??(!error&&example&&question===examples[example].question&&!sound?examples[example]:null)
 const draft=show&&proposedDraft(show.answer)
 useEffect(()=>{
  function navigate(){
   if(!reference||lock||!['#voice','#studio','#spoken'].includes(location.hash))return
   panel(location.hash==='#studio'?2:voiceFirst||location.hash==='#voice'?1:0)
   document.getElementById('spoken')?.scrollIntoView({block:'start'})
  }
  addEventListener('hashchange',navigate)
  return ()=>removeEventListener('hashchange',navigate)
 },[reference,lock])
 useEffect(()=>{if(note)void useFile(note)},[note])
 useEffect(()=>{alive.current=true;return ()=>{alive.current=false;rec.current?.stream.getTracks().forEach(t=>t.stop())}},[])
 useEffect(()=>{
  const url=sound?URL.createObjectURL(sound):''
  playback(url)
  return ()=>{if(url)URL.revokeObjectURL(url)}
 },[sound])
 function reset(){fail('');saved('');reply(null);setDictation(null);render(null);start('')}
 async function run(label:string,task:()=>Promise<void>){
  wait(label);fail('');saved('')
  try{await task()}catch(e){fail(e instanceof Error?e.message:'Could not finish. Check the recording.')}finally{wait('')}
 }
 async function useFile(file:Blob){
  reset();load(null)
  await run('Preparing sound',async()=>load(await voiceNote(file)))
 }
 async function record(){
  if(rec.current?.state==='recording'){rec.current.stop();return}
  if(listening)return
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){fail('Recording unavailable. Choose a short audio file.');return}
  let stream:MediaStream|undefined
  listen(true);fail('');wait('Requesting microphone access')
  try{
   stream=await navigator.mediaDevices.getUserMedia({audio:true})
   if(!alive.current){stream.getTracks().forEach(t=>t.stop());return}
   const recorder=new MediaRecorder(stream);rec.current=recorder
   const parts:Blob[]=[]
   recorder.ondataavailable=e=>parts.push(e.data)
   const timer=setTimeout(()=>{if(recorder.state==='recording')recorder.stop()},14000)
   recorder.onstop=()=>{
    clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop())
    if(!alive.current)return
    listen(false);void useFile(new Blob(parts,{type:recorder.mimeType}))
   }
   recorder.start();wait('')
  }catch{stream?.getTracks().forEach(t=>t.stop());listen(false);wait('');fail('Microphone unavailable. Choose an audio file instead.')}
 }
 async function interview(audio:boolean,preload=false){
  let file=sound
  if(preload){
   const r=await fetch(sampleVoice,{redirect:'error'})
   if(!r.ok)throw Error('Sample unavailable. Record a note or ask by text.')
   file=new File([await r.blob()],'example.wav',{type:'audio/wav'})
  }
  reply(null)
  const input=audio&&file?{mode:'audio',audio:await encode(file)}:{mode:'chat',note:question.trim()}
  const {token,...ids}=voice
  reply(await request<Turn>(useShared?shared:token,{kind:'interview',...(!useShared?{...ids,version:Number(ids.version)}:{}),episode,input}))
 }
 function apply(text:string,lang:string,source:string){
  if(text.length>240||!text.trim())return fail('The draft must fit 240 characters. Edit it manually.')
  onDraft(text,lang,source);saved('Copied to the correction field. Verify it against the recording before saving.')
 }
 async function check(id:string){
  const result=await request<Dub>(access,{kind:'dubStatus',job:id,target})
  render(result)
 }
 return <div className="review-tools">
  <div className="tools-tabs" role="group" aria-label="Spoken review tools">
   {tabs.map((name,i)=>{const Icon=icon[i];return <button key={name} aria-pressed={tab===i} disabled={lock} onClick={()=>{panel(i);fail('');saved('')}}><Icon size={15}/>{name}</button>})}
  </div>
  {tab===0&&<p>Speak a correction for episode {episode}. Compare the raw transcript with Dictate’s cleaned text before using it.</p>}
  {tab===1&&<>
   <p>Ask the reviewer about episode {episode}. Include the pick order, destination and evidence of earlier handling.</p>
   {(useShared||canCall)&&<div className="voice-call">
    <small>{useShared?'Shared trial · No API key required':'Personal Voice Agents · uses your credits'}</small>
    {sampleVoice&&!sound&&<><p>Listen to the sample question or record your own below.</p><audio controls src={sampleVoice} preload="metadata" aria-label="Sample question"/></>}
    <p>Each live question opens one session. Kinetic sends the chosen audio or text and episode number to Sarvam. Only share permitted inputs.</p>
    <div className="tools-row">
     {sampleVoice&&!sound&&<button className="call-live" disabled={lock} onClick={()=>void run('Speaking with Samvaad',()=>interview(true,true))}>Ask live with sample</button>}
     {sound&&<button className="call-live" disabled={lock} onClick={()=>void run('Speaking with Samvaad',()=>interview(true))}>Ask with recording</button>}
     <button disabled={lock||question.trim().length<5} onClick={()=>void run('Checking the question',()=>interview(false))}>Ask by text</button>
    </div>
    {pending&&<small role="status">{pending} · {seconds}s · keep this tab open</small>}
   </div>}
   {!useShared&&!canCall&&connection&&<small>Configure Voice Agents in Connections or use local review.</small>}
  </>}
  {tab===2&&<p>Dub a short English review note for another operator. Translation supports discussion. The training label stays unchanged.</p>}
  {tab===2&&example===20&&<figure>
   <video controls playsInline preload="metadata" aria-label="Hindi review of UR5 episode 20" src="/operator/ur5-20-hi.mp4">
    <track kind="subtitles" label="Hindi" srcLang="hi" src="/operator/ur5-20-hi.vtt" default/>
   </video>
   <figcaption>Saved Hindi dub · two wrist excerpts · generated narration</figcaption>
   <div className="tools-row"><a href="/operator/ur5-20-en.mp4" target="_blank" rel="noreferrer">Original English</a>
    <a href="/operator/ur5-20-hi.srt" download>Hindi subtitles</a></div>
  </figure>}
  <div className="tools-row">
   <button disabled={busy||!!pending} onClick={()=>void record()}>{listening?<Square size={16}/>:<Mic size={16}/>}{listening?'Stop recording':'Record note'}</button>
   <label className="attach-note">Choose audio<input type="file" aria-label="Choose operator audio" accept="audio/*" disabled={lock} onChange={e=>{
    const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void useFile(file)
   }}/></label>
   {sound&&<button disabled={lock} onClick={()=>{reset();load(null)}}>Clear note</button>}
  </div>
  <small>{listening&&!pending?'Recording · stops after 14 seconds':'Local until sent · 1–15 seconds · up to 4 MB'}</small>
  {preview&&<audio controls src={preview} aria-label="Your operator note"/>}
  {tab===0&&<>
   {!sound&&sample&&<><small>Saved Dictate run · generated English speech</small>
    <audio controls src={'/operator/note'+episode+'.wav'} aria-label="Example correction"/></>}
   {sound&&<div className="tools-row"><select aria-label="Spoken language" disabled={lock} value={native} onChange={e=>{speak(e.target.value);setDictation(null)}}>
    {languages.map(l=><option value={l.code} key={l.code}>{l.name}</option>)}</select>
    <button disabled={lock||!access} onClick={()=>void run('Transcribing',async()=>setDictation(await request<Transcript>(access,{kind:'dictate',audio:await encode(sound),language:native})))}>Run Dictate</button></div>}
   {read&&<div className="tool-answer">
    <small>{dictation?'Live':'Saved'} · heard</small><p>{read.transcript}</p>
    {read.degraded?<p role="alert">Finishing failed. Check the original transcript manually.</p>:<>
     <small>Cleaned draft</small><p>{read.text}</p>
     <button disabled={lock||read.text.length>240} onClick={()=>apply(read.text,dictation?native:'en-IN',dictation?'Live Dictate':'Saved Dictate')}>Use Dictate draft</button>
    </>}
   </div>}
  </>}
  {tab===1&&<>
   <textarea rows={4} maxLength={1200} disabled={lock} aria-label="Question for the reviewer" value={question} onChange={e=>{write(e.target.value);reply(null)}}/>
   {!pending&&show&&<div className="tool-answer"><small>{turn?'Live Samvaad session':'Saved Samvaad chat test'}</small>
    {!turn&&example===20&&<p>This challenge withholds context. The trace shows displacement, but no confirmed earlier grip of the red cylinder.</p>}
    {turn&&<><p>{show.question}</p><small>Reviewer answer</small></>}<p>{show.answer}</p>
    {turn?.audio&&<audio controls src={playable(turn.audio)} aria-label="Voice Agents reply"/>}
    {draft&&<button disabled={lock} onClick={()=>apply(draft,'en-IN',turn?'Live Samvaad':'Saved Samvaad')}>Use reviewer draft</button>}
   </div>}
   {!connection&&<details><summary>Use my own Voice Agents workspace</summary>
    <p>Use a committed <a href="https://indus.sarvam.ai/samvaad/deploy/with-code" target="_blank" rel="noreferrer">Samvaad agent</a> with no tools. <a download href="/operator/reviewer.txt">Download instructions</a></p>
    {Object.entries(fields).map(([k,label])=><label key={k} className="tool-field">{label}
     <input autoComplete="off" type={k==='token'?'password':'text'} maxLength={k==='token'?512:100} disabled={lock}
      value={voice[k as keyof typeof voice]} onChange={e=>{setup({...voice,[k]:e.target.value.trim()});reply(null)}}/></label>)}
    <p>Each question opens one billable session with your agent. Only the selected question or recording, episode number and connection details go to Sarvam via Kinetic. No phone calls.</p>
    <div className="tools-row">


     <button disabled={lock} onClick={()=>setup(emptyVoice)}>Disconnect agent</button>
    </div>
   </details>}
  </>}
  {tab===2&&<>
   <div className="tools-row"><select aria-label="Dub language" value={target} disabled={lock||!!job} onChange={e=>translate(e.target.value)}>
    {languages.slice(1).map(l=><option key={l.code} value={l.code}>{l.name}</option>)}</select>
    {!job?<button disabled={lock||!access||!sound||sound.size>320044} onClick={()=>void run('Uploading to Content Studio',async()=>{
     if(!sound)return
     const out=await request<{job:string}>(access,{kind:'dub',audio:await encode(sound),target})
     start(out.job);render({progress:0})
    })}>Start dub</button>:!dub?.media&&<button disabled={lock||!access} onClick={()=>void run('Checking exports',()=>check(job))}>Check exports</button>}
   </div>
   <p>One speaker · 1–10 seconds · preset voice, no cloning. Keep this page open to collect your exports.</p>
   {job&&<small>Job {job} · {dub?.media?'ready':(dub?.progress??0)+'% · check again for both exports'}</small>}
   {dub?.media&&<><audio aria-label="Dubbed note" controls src={playable(dub.media)}/><p>{dub.srt}</p>
    <div className="tools-row"><a download={'episode-'+episode+'-'+target+'.wav'} href={playable(dub.media)}>Save audio</a>
     <a download={'episode-'+episode+'-'+target+'.srt'} href={'data:text/plain;charset=utf-8,'+encodeURIComponent(dub.srt??'')}>Save subtitles</a></div></>}
  </>}
  {tab!==1&&<p>{access===shared?'Shared trial · sends the selected audio to Sarvam.':access?'Live actions use your Sarvam credits.':'Connect your Sarvam key for live actions.'} Only send permitted audio. Sarvam may retain it.</p>}
  {(pending||applied)&&<p role="status">{pending?pending+' · '+seconds+'s':applied}</p>}
  {error&&<p role="alert" className="tool-error">{error}</p>}
 </div>
}
