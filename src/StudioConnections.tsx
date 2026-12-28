import {useState} from 'react'
import {ShieldCheck,Unplug} from 'lucide-react'
import {request,shared,type Access} from './operatorClient.ts'
import {fields,emptyVoice,type VoiceConfig} from './SpokenReview.tsx'
import type {Trial} from './useTrial.ts'
import sample from '../operator/cowork-ur5.json'

export const modes=['Local only','Shared trial','Personal keys'] as const
export type Connection={mode:typeof modes[number],general:string,voice:VoiceConfig,agent:string,consent:boolean}
export const initial:Connection={mode:'Local only',general:'',voice:emptyVoice,agent:'',consent:false}
export function enabled(c:Connection,trial:Trial|null):{access:Access,voice:VoiceConfig,agent:string}{
 const on=c.consent&&c.mode!=='Local only'
 const personal=on&&c.mode==='Personal keys'
 const access:Access=personal?c.general:on&&trial?shared:''
 return {access,voice:personal?c.voice:emptyVoice,agent:personal?c.agent:''}
}
export const remainingText=(trial:Trial|null)=>trial?trial.voice+' voice · '+trial.actions+' other actions left across all visitors through Dec 31 IST':'Shared service unavailable. Continue locally or connect your account.'
export function StudioConnections({c,update,trial}:{c:Connection,update:(c:Connection)=>void,trial:Trial|null}){
 const [busy,wait]=useState(''),[status,set]=useState<Record<string,string>>({})
 const personal=c.mode==='Personal keys',voice=c.voice
 const keyOk=(k:string)=>/^[!-~]{8,512}$/.test(k)
 function change(newC:Partial<Connection>){set({});update({...c,...newC,consent:false})}
 async function test(service:string,fn:()=>Promise<unknown>){
  wait(service)
  try{await fn();set({...status,[service]:'Verified with a live response'})}catch(e){set({...status,[service]:e instanceof Error?e.message:'Failed. Verify the connection.'})}
  finally{wait('')}
 }
 function probe(label:string,valid:boolean,fn:()=>Promise<unknown>){
  return <div className="row"><button disabled={!valid||!!busy||!c.consent} onClick={()=>void test(label,fn)}>{busy===label?'Checking…':'Test '+label+' live'}</button>
   <small role="status">{status[label]??(valid?'Ready for a test':'Details incomplete')}</small></div>
 }
 return <>
  <h1>Connections</h1><p className="intro">Choose who pays for live review. Import, editing and local training work without a Sarvam account.</p>
  <section className="panel stack"><div className="row">{modes.map(mode=><button key={mode} disabled={!!busy} aria-pressed={mode===c.mode} onClick={()=>change({mode})}>{mode}</button>)}</div>
   {c.mode==='Local only'?<p>Provider requests are disabled. Hugging Face and LeRobot conversions use a separate, explicit import action.</p>:<>
    {!personal&&<p>{remainingText(trial)}. Shared requests use fixed Kinetic agents. A failed attempt can consume a slot. Switching accounts is always manual.</p>}
    <label className="check"><input type="checkbox" disabled={!!busy} checked={c.consent} onChange={e=>update({...c,consent:e.target.checked})}/>I can share the selected input with Sarvam via Kinetic. Each live action or test may use {personal?'my credits':'the shared allowance'}. Sarvam may retain the input.</label>
    <small>Only the chosen audio, text, document, reference crops or numerical scores are sent. Telemetry and local camera files stay on this device during review.</small>
   </>}
   <div className="row"><ShieldCheck size={18}/> Tab memory only · no keys in projects or runs
    <button disabled={!!busy} onClick={()=>{set({});update(initial)}}><Unplug size={15}/> Disconnect all</button></div>
  </section>
  {personal&&<>
   <section className="panel stack"><h2>Sarvam inference</h2>
    <label>Inference API key<input type="password" autoComplete="off" maxLength={512} value={c.general} disabled={!!busy} onChange={e=>change({general:e.target.value.trim()})}/></label>
    <p>Dictate, translation, Document AI, Content Studio and camera checks. This test translates a fixed Hindi sentence. Changing a credential clears consent.</p>
    {probe('translation',keyOk(c.general),()=>request(c.general,{kind:'translate',language:'hi-IN',text:'डिब्बा उठाएँ।'}))}
   </section>
   <section className="panel stack"><h2>Voice Agents</h2><p>Use a committed Samvaad agent with no tools. <a href="/operator/reviewer.txt" download>Get reviewer instructions</a>. A test opens one text session with a fixed question about episode 14.</p>
    <div className="grid">{Object.entries(fields).map(([k,label])=><label key={k}>{label}
     <input type={k==='token'?'password':'text'} autoComplete="off" maxLength={k==='token'?512:100} disabled={!!busy} value={voice[k as keyof VoiceConfig]} onChange={e=>change({voice:{...voice,[k]:e.target.value.trim()}})}/></label>)}</div>
    {probe('voice agent',keyOk(voice.token)&&[voice.org_id,voice.app_id,voice.workspace_id].every(x=>/^[a-zA-Z0-9_-]{3,100}$/.test(x))&&Number(voice.version)>0,()=>{
     const {token,...ids}=voice
     return request(token,{kind:'interview',episode:14,...ids,version:+ids.version,input:{mode:'chat',note:'What evidence is needed before calling an action a return?'}})
    })}
   </section>
   <section className="panel stack"><h2>Cowork analyst</h2><p>Optional. Uses your inference key. Test with public UR5 aggregate scores. Creating an analyst saves a private version on your account.</p>
    <label>Managed Agents ID<input autoComplete="off" disabled={!!busy} value={c.agent} maxLength={120} onChange={e=>change({agent:e.target.value.trim()})}/></label>
    {c.agent?probe('analyst',keyOk(c.general),()=>request(c.general,{kind:'cowork',agent:c.agent,metrics:sample.metrics})):
     <div className="row"><button disabled={!!busy||!keyOk(c.general)||!c.consent} onClick={()=>void test('create',async()=>{
      const {agent}=await request<{agent:string}>(c.general,{kind:'provisionAnalyst'})
      update({...c,agent})
     })}>Create private analyst</button><small>{status.create}</small></div>}
   </section>
  </>}
  <section className="panel stack">
   <h2>Private worker</h2>
   <p>Use the Python SDK to refit a project on your own worker. Training in this browser needs no setup.</p>
   <div className="row"><a download href="/templates/kinetic_policy_client-1.1.0-py3-none-any.whl">Python wheel · 1.1.0</a><a download href="/templates/replay_project.py">Download replay_project.py</a></div>
   <details>
    <summary>Run an exported project in Python</summary>
    <div className="stack">
     <p>Choose <b>Train &amp; compare → Export with telemetry</b>. Put the .kproject and both downloads in one folder.</p>
     <p><a href="https://github.com/abhinav-nav/Kinetic/blob/main/studio/DEVELOPMENT.md" target="_blank" rel="noreferrer">Start a private worker ↗</a> on this computer at <code>http://127.0.0.1:4181</code> or set <code>KINETIC_URL</code> to your own worker. Set <code>KINETIC_KEY</code> privately to reuse a workspace. A blank key starts a new workspace.</p>
     <p>Run these commands from the download folder. The script sends settings, numeric telemetry and review text to the worker you choose.</p>
     <code>python -m pip install kinetic_policy_client-1.1.0-py3-none-any.whl</code>
     <code>python replay_project.py experiment.kproject worker.zip</code>
     <small>Choose a new output filename for each run. Add --delete to remove the worker copy after a verified download.</small>
    </div>
   </details>
  </section>
 </>
}
