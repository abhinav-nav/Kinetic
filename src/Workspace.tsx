import React,{useEffect,useMemo,useRef,useState} from 'react'
import {
  Archive,ArrowLeft,ArrowRight,Check,ChevronRight,Clock3,Columns2,Copy,Download,Eye,FileCheck2,
  FlaskConical,FolderPlus,History,KeyRound,Layers,LockKeyhole,LogOut,Pause,Play,Plus,
  RefreshCw,RotateCcw,ScanLine,ShieldCheck,StepBack,StepForward,TriangleAlert,Upload,Users,X
} from 'lucide-react'
import {type QueueEntry, readTake} from './storage.ts'
import {download,pack,unpack,digest,type Capture} from './archive.ts'
import {cap,other,time,titles} from './domain.ts'
import {Evidence,EvidenceComparison,TaskLine,Timeline} from './view.tsx'
import {TaskComparison} from './TaskComparison.tsx'
import {CommandProof} from './CommandProof.tsx'
import {BatchTransfer} from './BatchTransfer.tsx'
import {retakes} from './retakes.ts'
import {RetakeCard} from './RetakeCard.tsx'
import {instructionConflict} from './instruction.ts'
import {excursionFrame,frameIndex,playerKey,stepTime,loopTime,eventWindow} from './playback.ts'
import {offscreen,simulate} from './scene.ts'
import {team,teamArchive,setTeamToken,TeamError,type Release,type Item,type Event as TeamEvent,type Project,type Responses,type Snapshot,type User} from './workspaceApi.ts'
import {readRelease,type TeamManifest} from './checkRelease.ts'
import type {Transfer} from './releaseDownload.ts'
import './workspace.css'

type Job=(label:string,run:()=>Promise<void>)=>void
type Base={busy:boolean,job:Job}
type Session=Responses['status']
type Detail=Responses['open']
type Menu='queue'|'submit'|'new'|'team'|'releases'|'events'
const nice=(s:string)=>s.slice(0,7).toUpperCase()
const date=(s:string)=>new Date(s).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
const quantity=(n:number,s:string)=>n+' '+s+(n===1?'':'s')
const verdict=(x:Item)=>x.review==='pending'?(x.hold?'Hold':x.audit==='inspect'?'Inspect':'Eligible'):cap(x.review)
const risk=(x:Item)=>x.hold&&x.finalFramePass
const eligible=(x:Item)=>x.review==='accepted'&&!x.simulated&&!x.hold
function label(t:Item){
 if(!t.hold)return t.audit==='inspect'?'Inspect evidence':'Clean transfer'
 if(/instruction check/i.test(t.reason))return 'Instruction conflict'
 if(/after placement|left the .* landing area|settled position/i.test(t.reason))return 'Placement changed'
 if(/camera|background|registration|mat shift/i.test(t.reason))return 'Check alignment'
 if(/disappear|visibility|not be measured/i.test(t.reason))return 'Visibility loss'
 if(/both blocks moved/i.test(t.reason))return 'Both blocks moved'
 if(/gap|clock/i.test(t.reason))return 'Frame gap'
 if(/start position/i.test(t.reason))return 'Unconfirmed start'
 return t.result.status==='ready'?'Evidence hold':titles[t.result.status]
}
const hasClaim=(t:Item,now:number)=>!!t.claim&&Date.parse(t.claim.expires)>now
function useNow(){
 const [now,set]=useState(()=>Date.now())
 useEffect(()=>{const id=setInterval(()=>set(Date.now()),1000);return ()=>clearInterval(id)},[])
 return now
}
function Intro(){
 const [final,show]=useState(false)
 const demo=useMemo<Capture>(()=>{
  const task={object:'red',bin:'blue'} as const
  return {origin:'fixture',scene:'detour',command:{text:'Move red to blue',source:'Fixture',task},samples:simulate(offscreen(),'detour',task)}
 },[])
 return <div className="kw-intro">
  <small>ROBOTICS DATA REVIEW</small>
  <h2>A correct ending can hide a bad take.</h2>
  <Evidence c={demo} t={final?6000:3000} hidden={final}/>
  <div className="kw-line">
   <div className="switch">
    <button type="button" aria-pressed={!final} className={!final?'selected':''} onClick={()=>show(false)}>Motion · 3s</button>
    <button type="button" aria-pressed={final} className={final?'selected':''} onClick={()=>show(true)}>Final frame · 6s</button>
   </div>
   <span className="kw-mono">RED → BLUE</span>
  </div>
  <p>{final?'Red finishes in blue. The last image alone hides the extra movement.':'The operator moved green first. Reviewers can see exactly when this happened and hold the recording.'}</p>
 </div>
}

function Access({initialized,job,busy,enter}:{initialized:boolean,enter:(user:User)=>void}&Base){
 const [join,setJoin]=useState(false)
 const mode=!initialized?'setup':join?'join':'login'
 const title=mode==='setup'?'Create station owner':join?'Join this workspace':'Sign in'
 function handle(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault()
  const f=new FormData(e.currentTarget)
  const data={name:String(f.get('name')).trim(),password:String(f.get('password')),...(join?{code:String(f.get('code')).trim()}:{})}
  job(title,async()=>{
   const session=await team(mode,data)
   setTeamToken(session.token);enter(session.user)
  })
 }
 return <div className="kw-access panel">
  <Intro/>
  <div className="kw-access-form">
   <div className="kw-sample-invite">
    <a className="secondary" href="/?sample"><FlaskConical/> Try a sample review <ArrowRight/></a>
    <p className="kw-hint">Three synthetic transfers. No account, camera or credits needed.</p>
   </div>
   <small><LockKeyhole size={14}/> LOCAL WORKSPACE</small>
   <h2>{title}</h2>
   <p>{!initialized?'The first owner manages projects, invites reviewers and freezes local releases. Use a dedicated station password.':join?'Use the invitation code from your station owner.':'Sign in with your station credentials to continue reviewing.'}</p>
   {initialized&&<div className="switch">
    <button disabled={busy} aria-pressed={!join} className={!join?'selected':''} onClick={()=>setJoin(false)}>Sign in</button>
    <button disabled={busy} aria-pressed={join} className={join?'selected':''} onClick={()=>setJoin(true)}>Use invite</button>
   </div>}
   <form onSubmit={handle} key={mode} className="kw-stack">
    <label>Member name<input name="name" required minLength={2} maxLength={48} autoComplete="username" placeholder="Your name"/></label>
    {join&&<label>Invite code<input name="code" required autoComplete="off" spellCheck={false}/></label>}
    <label>Password<input name="password" type="password" required minLength={12} maxLength={128} autoComplete={mode==='login'?'current-password':'new-password'} placeholder="12–128 characters"/></label>
    <button className="primary" disabled={busy}>{title} <ArrowRight/></button>
   </form>
   <p className="kw-hint">The workspace stores shared evidence on this station. Your personal review queue stays separate.</p>
  </div>
 </div>
}

function Members({job,busy}:Base){
 const [members,set]=useState<Responses['members']['members']>()
 const [invite,code]=useState<(Responses['invite']&{role:string})>()
 const [copied,copy]=useState(false)
 const [role,choose]=useState<'operator'|'reviewer'>('reviewer')
 const [confirm,ask]=useState('')
 const now=useNow()
 async function read(){set((await team('members')).members)}
 useEffect(()=>{job('Loading members',read)},[])
 const active=invite&&Date.parse(invite.expires)>now
 return <div className="kw-members">
  <div className="panel kw-pad">
   <div className="kw-line"><h2>Station members</h2><button className="sub" disabled={busy} onClick={()=>job('Loading members',read)}><RefreshCw/> Refresh</button></div>
   <p>All members can view projects, recordings and review notes.</p>
   {members?.map(m=><div className="kw-line kw-person" key={m.id}>
     <div><strong>{m.name}</strong><p>{cap(m.role)}{m.revoked?' · Revoked':''}</p></div>
     {m.role!=='owner'&&!m.revoked&&(confirm===m.id?<div className="kw-actions">
       <button disabled={busy} className="sub" onClick={()=>ask('')}>Cancel</button>
       <button disabled={busy} className="secondary kw-danger" onClick={()=>job('Revoking access',async()=>{await team('revoke',{id:m.id});ask('');await read()})}>Confirm revocation</button>
     </div>:<button className="sub" disabled={busy} onClick={()=>ask(m.id)}>Revoke access</button>)}
   </div>)}
  </div>
  <div className="panel kw-pad kw-stack">
   <small>OWNER CONTROL</small><h2>Invite a teammate</h2>
   <label>Access level<select value={role} onChange={e=>choose(e.target.value as typeof role)}>
    <option value="reviewer">Reviewer</option><option value="operator">Operator</option>
   </select></label>
   <p>{role==='reviewer'?'Reviewers can claim takes, record decisions and exclude unsuitable evidence.':'Operators can submit recordings from the local queue and load synthetic examples.'}</p>
   <button className="primary" disabled={busy} onClick={()=>job('Creating invite',async()=>{const r=await team('invite',{role});code({...r,role});copy(false)})}><KeyRound/> Create invite code</button>
   {invite&&<div className="kw-invite" role="status">{active?<><small>{invite.role.toUpperCase()} · EXPIRES {date(invite.expires)}</small>
    <code>{invite.code}</code>
    <button className="secondary" onClick={()=>job('Copying code',async()=>{await navigator.clipboard.writeText(invite.code);copy(true)})}><Copy/> {copied?'Copied':'Copy code'}</button>
   </>:<span>Code expired. Create another to continue.</span>}</div>}
   <p className="kw-hint">Share this code privately. The recipient opens this station and chooses Use invite. The code expires after 15 minutes.</p>
  </div>
 </div>
}

function Submit({takes,project,busy,submit,job,items,reload,open,queue,initial,selected}:{takes:QueueEntry[],project:Project,submit:(id:string)=>void,selected?:string,
 items:Item[],reload:()=>Promise<unknown>,open:(id:string)=>void,queue:(id:string)=>void,initial:string}&Base){
 const [batch,setBatch]=useState(!!initial)
 const available=takes.some(t=>t.batch)
 return <>
  {available&&<div className="switch kbt-switch">
   <button aria-pressed={!batch} disabled={busy} className={!batch?'selected':''} onClick={()=>setBatch(false)}>Single take</button>
   <button aria-pressed={batch} disabled={busy} className={batch?'selected':''} onClick={()=>setBatch(true)}>Video batch</button>
  </div>}
  {batch&&available?<BatchTransfer {...{takes,project,busy,job,items,reload,open,queue,initial}}/>:
    <SubmitOne {...{takes,project,busy,submit,items}} initial={selected}/>}
 </>
}
function SubmitOne({takes,project,busy,submit,items,initial}:{takes:QueueEntry[],project:Project,busy:boolean,submit:(id:string)=>void,items:Item[],initial?:string}){
 const [id,choose]=useState(initial??'')
 const selected=takes.find(x=>x.id===id)
 const parent=selected?.parent&&items.find(x=>x.takeId===selected.parent)
 const [consent,set]=useState(false)
 return <section className="panel kw-pad kw-submit kw-stack">
  <small>LOCAL QUEUE → {project.name}</small>
  <h2>Submit a recording</h2>
  <p>Select a take from this browser. The station will run its own checks and start a fresh team review. This leaves the original take unchanged.</p>
  {!takes.length?<p className="notice">Your local queue is empty. Save a recording in Capture or add a simulation from Replay.</p>:<>
   <label>Local take<select value={id} onChange={e=>{choose(e.target.value);set(false)}}>
    <option value="">Choose a recording</option>
    {takes.map(t=><option value={t.id} key={t.id}>{nice(t.id)} · {date(t.created)} · {t.command.task.object} → {t.command.task.bin} · {t.origin==='camera'?'Camera':t.origin==='video'?'Video':'Simulation'}</option>)}
   </select></label>
   {selected&&<div className="kw-preview"><TaskLine task={selected.command.task}/><p>{selected.command.text}</p>
     <span>{selected.samples.length} samples · {time(selected.samples.at(-1)!.t)} · {titles[selected.result.status]}</span>
     {selected.parent&&<p>Retry of {nice(selected.parent)} · {parent?'The station checks the task and recording type before linking attempts.':'Parent missing here. Choose its project to compare attempts.'}</p>}
   </div>}
   <p className="kw-privacy">This sends the selected evidence bundle to the station server. It can contain camera frames, spoken words as text, tracking data, timestamps and reviewer notes. Workspace members can inspect shared evidence. Earlier decisions never transfer as approval.</p>
   <label className="kw-consent"><input type="checkbox" checked={consent} disabled={!selected||busy} onChange={e=>set(e.target.checked)}/>I have permission to share this recording with the workspace.</label>
   <button className="primary" disabled={!selected||!consent||busy} onClick={()=>submit(id)}><Upload/> Submit to project</button>
  </>}
 </section>
}

function Activity({events,items,open,busy}:{events:TeamEvent[],items:Item[],open?:(id:string)=>void,busy:boolean}){
 const [count,show]=useState(15)
 const sorted=[...events].sort((a,b)=>b.id-a.id)
 const byId=new Map(items.map(x=>[x.id,x]))
 return <section className="panel kw-pad kw-history">
   <div className="kw-line"><h3><History size={17}/> Decision history</h3><small>{quantity(events.length,'recent event')}</small></div>
   {sorted.length===0&&<p>No recent events recorded.</p>}
   <ol>{sorted.slice(0,count).map(e=>{
    const row=e.itemId&&byId.get(e.itemId)
    return <li key={e.id}>
     <div><strong>{e.actor}</strong> · {cap(e.action.replace(/[._-]+/g,' '))}{e.detail&&<p>{e.detail}</p>}
      {row&&open&&<button className="kw-link" disabled={busy} onClick={()=>open(row.id)}>Open {nice(row.takeId)} <ArrowRight/></button>}
     </div><time dateTime={e.at}>{date(e.at)}</time>
    </li>
   })}</ol>
   {events.length>count&&<button className="sub" onClick={()=>show(count+15)}>Load earlier events</button>}
 </section>
}

const fileSize=(n:number)=>n<1048576?Math.ceil(n/1024)+' KiB':(n/1048576).toFixed(1)+' MiB'

function ArchiveDownload({release,verify,close,busy,job}:Base&{release:Release,verify:(signal:AbortSignal)=>Promise<void>,close:()=>void}){
 const [pending,wait]=useState(false)
 const [copied,copy]=useState(false)
 const [progress,report]=useState<Transfer>()
 const [ready,set]=useState<{url:string,sha256:string,size:number}>()
 const command=ready?'npm run --silent verify:team -- "$HOME/Downloads/kinetic-'+release.id+'.zip" --expect-sha256 '+release.sha256+' --zip-sha256 '+ready.sha256:''
 const [message,say]=useState('')
 const [error,fail]=useState('')
 const controller=useRef<AbortController|null>(null)
 useEffect(()=>()=>controller.current?.abort(),[])
 useEffect(()=>()=>{if(ready)URL.revokeObjectURL(ready.url)},[ready])
 function prepare(){
  job('Preparing private ZIP',async()=>{
   const operation=new AbortController()
   controller.current=operation
   wait(true);fail('');say('');report(undefined)
   try{
    await verify(operation.signal)
    operation.signal.throwIfAborted()
    const result=await teamArchive(release,operation.signal,report)
    operation.signal.throwIfAborted()
    set({url:URL.createObjectURL(result.blob),sha256:result.sha256,size:result.blob.size})
   }catch(e){
    if(e instanceof TeamError&&e.status===401)throw e
    if(operation.signal.aborted)say('Cancelled. No ZIP was saved.')
    else fail(e instanceof Error?e.message:'Could not prepare the ZIP. Please retry.')
   }finally{
    controller.current=null
    wait(false)
   }
  })
 }
 return <section aria-label="Private release download" className="kw-archive">
   <h3><Archive size={17}/> {quantity(release.count,'recording')} with evidence and audits</h3>
   <p className="kw-privacy"><b>This ZIP is unencrypted.</b> It can contain private images, transcripts and reviewer notes. Confirm you have permission to save these files on this device.</p>
   {error&&<p className="kw-transfer-error" role="alert">{error}</p>}
   {pending?<div className="kw-line">
     <div className="kw-progress" role="status">
      <span>{!progress?'Checking the manifest and preparing files…':progress.phase==='checking'?'Verifying ZIP checksum…':fileSize(progress.bytes)+' of '+fileSize(progress.total)}</span>
      {progress?.phase==='receiving'?<progress aria-label="Receiving ZIP" max={progress.total} value={progress.bytes}/>:<progress aria-label="Preparing ZIP"/>}
     </div>
     <button className="secondary" onClick={()=>controller.current?.abort()}>Cancel</button>
   </div>:ready?<div>
    <b role="status"><Check size={16}/> ZIP size and SHA-256 match · {fileSize(ready.size)}</b>
    <small>ZIP SHA-256</small><code>{ready.sha256}</code>
    <div className="kw-actions">
     <a className="primary" download={'kinetic-'+release.id+'.zip'} href={ready.url} onClick={()=>say('Download requested. Check your browser for completion.')}><Download/> Download ZIP</a>
     <button className="sub" disabled={busy} onClick={close}>Close</button>
    </div>
    <details className="kw-files">
     <summary>Verify ZIP offline</summary>
     <p>Run this from the matching Kinetic source folder. Adjust the Downloads path if needed. The verifier checks both digests and remeasures the saved frames without extracting the ZIP.</p>
     <code>{command}</code>
     <button disabled={busy} className="secondary" onClick={()=>job('Copying ZIP verification command',async()=>{
      await navigator.clipboard.writeText(command);copy(true)
     })}><Copy/> {copied?'Copied':'Copy ZIP command'}</button>
    </details>
   </div>:<>
    <p className="kw-hint">The browser prepares up to 128 MiB. For larger releases, choose Verify and save individual files.</p>
    <div className="kw-actions">
      <button className="primary" disabled={busy} onClick={prepare}><Archive/> Confirm and prepare ZIP</button>
      <button className="sub" disabled={busy} onClick={close}>Cancel</button>
    </div>
   </>}
   {message&&<p role="status">{message}</p>}
 </section>
}

function ReleaseFiles({row,busy,job}:Base&{row:TeamManifest['rows'][number]}){
 const [message,say]=useState('')
 async function save(kind:'evidence'|'audit'){
  say('')
  if(kind==='audit'){
   const {report,item}=await team('open',{id:row.id})
   const raw=JSON.stringify(report)
   if(item.id!==row.id||report.id!==row.takeId||await digest(raw)!==row.auditSha256)
    throw Error('The server audit differs from the manifest. Refresh and verify again.')
   download(row.id+'.audit.json',raw)
  }else{
   const {bundle}=await team('bundle',{id:row.id})
   const take=await unpack(bundle)
   if(take.id!==row.takeId||bundle!==await pack(take,row.evidenceSha256))
    throw Error('The evidence differs from the manifest. Refresh and verify again.')
   download(row.id+'.kinetic.json',bundle)
  }
  say(cap(kind)+' download requested. Check your browser for completion.')
 }
 return <details className="kw-files">
   <summary>Individual files</summary>
   <p>Store these private files securely. The evidence contains frames and notes. The audit contains tracking data.</p>
   <small>EVIDENCE SHA-256</small><code>{row.evidenceSha256}</code>
   <small>AUDIT SHA-256</small><code>{row.auditSha256}</code>
   <div className="kw-actions">
    <button disabled={busy} className="secondary" onClick={()=>job('Checking private evidence',()=>save('evidence'))}><Download/> Save evidence</button>
    <button disabled={busy} className="secondary" onClick={()=>job('Checking server audit',()=>save('audit'))}><Download/> Save audit</button>
   </div>
   {message&&<p role="status">{message}</p>}
 </details>
}

function VerifiedFiles({manifest,busy,job,open}:Base&{manifest:TeamManifest,open:(id:string)=>void}){
 const [count,more]=useState(12)
 const [copied,copy]=useState(false)
 const command='npm run --silent verify:team -- release.json evidence audits --expect-sha256 '+manifest.sha256
 return <div className="kw-verified">
   <b><Check size={16}/> Manifest and accepted recordings match</b>
   <p>Open a take to inspect it, or save its evidence and audit separately. Each file is checked against this manifest before download.</p>
   <details className="kw-files">
    <summary>Verify the extracted files</summary>
    <p>From the Kinetic checkout, run this command with the paths to your private release files. It checks the manifest digest and replays the evidence against the server audits.</p>
    <code>{command}</code>
    <button disabled={busy} className="secondary" onClick={()=>job('Copying verification command',async()=>{
     await navigator.clipboard.writeText(command);copy(true)
    })}><Copy/> {copied?'Copied':'Copy command'}</button>
   </details>
   {manifest.rows.slice(0,count).map(row=><div key={row.id}>
     <div className="kw-line">
       <button disabled={busy} className="kw-link" onClick={()=>open(row.id)}>Open {nice(row.takeId)} <ArrowRight/></button>
       <span title={row.id}>Item · {nice(row.id)}</span>
     </div>
     <ReleaseFiles row={row} busy={busy} job={job}/>
   </div>)}
   {count<manifest.rows.length&&<button className="sub" onClick={()=>more(count+12)}>Show more · {manifest.rows.length-count} remaining</button>}
 </div>
}

function Releases({data,owner,freeze,busy,job,open,projectId}:{data:Snapshot,owner:boolean,freeze:()=>void,open:(id:string)=>void,projectId:string}&Base){
 const [verified,show]=useState<TeamManifest>()
 const [archive,choose]=useState('')
 async function inspect(release:Release,save:boolean,signal?:AbortSignal){
  show(undefined)
  const {manifest}=await team('manifest',{id:release.id},signal)
  const checked=await readRelease(JSON.stringify(manifest),release.sha256)
  signal?.throwIfAborted()
  const index=new Map(data.items.filter(eligible).map(x=>[x.id,x]))
  const match=checked.rows.every(row=>{
   const item=index.get(row.id)
   return item?.takeId===row.takeId&&item.projectId===projectId&&item.origin===row.origin&&
    item.reviewedAt===row.reviewedAt&&item.result.at===row.decisionMs&&
    item.task.object===row.task.object&&item.task.bin===row.task.bin
  })
  if(checked.projectId!==projectId||checked.id!==release.id||checked.rows.length!==release.count||
    checked.created!==release.created||!match)
   throw Error('This manifest differs from the selected release or queue. Refresh and verify again.')
  show(checked)
  if(save)download('release.json',JSON.stringify(checked))
 }
 const [confirm,ask]=useState(false)
 const real=data.items.filter(eligible)
 const samples=data.items.filter(x=>x.simulated)
 const held=data.items.filter(x=>x.hold)
 return <div className="kw-members">
   <section className="panel kw-pad">
    <h2>Frozen manifests</h2>
    <p>Each release preserves a fixed set of accepted recordings. Export the full ZIP or verify the manifest to save individual files.</p>
    {!data.releases.length&&<div className="kw-zero"><Layers/><h3>No releases yet</h3><p>Accepted camera and video takes can enter a local manifest.</p></div>}
    {data.releases.map(r=><div className="kw-release" key={r.id+r.sha256}>
     <div className="kw-line"><strong>{nice(r.id)} · {quantity(r.count,'recording')}</strong>
      <div className="kw-actions">
       <button className="sub" disabled={busy} onClick={()=>job('Checking manifest',()=>inspect(r,false))}><ShieldCheck/> Verify</button>
       <button className="secondary" disabled={busy} onClick={()=>job('Checking manifest',()=>inspect(r,true))}><Download/> Manifest</button>
       <button className="primary" disabled={busy} aria-expanded={archive===r.id} onClick={()=>choose(archive===r.id?'':r.id)}><Archive/> Release ZIP</button>
      </div>
     </div>
     <p>{date(r.created)} · {r.createdBy}</p><small>MANIFEST SHA-256</small><code>{r.sha256}</code>
     {archive===r.id&&<ArchiveDownload release={r} busy={busy} job={job} close={()=>choose('')} verify={signal=>inspect(r,false,signal)}/>}
     {verified?.id===r.id&&verified.sha256===r.sha256&&<VerifiedFiles manifest={verified} busy={busy} job={job} open={open}/>}
    </div>)}
   </section>
   <div className="panel kw-pad kw-stack">
    <small>LOCAL RELEASE</small><h2>{quantity(real.length,'recording')} eligible</h2>
    <p>Only accepted camera and video takes are eligible. The server omits simulations, held evidence and undecided takes.</p>
    <div className="kw-line"><span>Simulations in project</span><strong>{samples.length}</strong></div>
    <div className="kw-line"><span>Held by verification</span><strong>{held.length}</strong></div>
    {owner?<>{confirm?<><p className="kw-privacy">This saves a permanent snapshot in the local workspace. No files are sent outside this station.</p>
     <button className="primary" disabled={busy||!real.length} onClick={()=>{ask(false);freeze()}}><LockKeyhole/> Confirm local freeze</button>
     <button className="sub" onClick={()=>ask(false)}>Cancel</button></>:<button className="primary" disabled={busy||!real.length} onClick={()=>ask(true)}><LockKeyhole/> Freeze release</button>}</>:<p>Only the owner can freeze a release.</p>}
   </div>
 </div>
}

type QueueProps={
 data:Snapshot,user:User,busy:boolean,seeded:boolean,seed:()=>void,submit:()=>void,open:(id:string)=>void,
 batch:string,selectBatch:(id:string)=>void,
 scope:'real'|'demo',setScope:(value:'real'|'demo')=>void
}
function Queue({data,user,busy,seeded,seed,submit,open,scope,setScope,batch,selectBatch}:QueueProps){
 const now=useNow()
 const [filter,change]=useState('All')
 const [search,find]=useState('')
 const [count,more]=useState(20)
 const canSubmit=user.role!=='reviewer'
 const demo=data.items.filter(x=>x.simulated)
 const recorded=data.items.filter(x=>!x.simulated)
 const active=demo.length&&recorded.length?scope:recorded.length?'real':'demo'
 const source=active==='demo'?demo:recorded
 const choices=new Map<string,number>()
 for(const x of source)if(x.batchRef)choices.set(x.batchRef.id,(choices.get(x.batchRef.id)??0)+1)
 const current=choices.has(batch)?batch:''
 const all=current?source.filter(x=>x.batchRef?.id===current):source
 const history=useMemo(()=>retakes(data.items),[data.items])
 const linked=all.filter(x=>history.byId.has(x.id))
 const originals=linked.filter(x=>!x.parentTakeId&&(x.hold||x.review==='excluded'&&x.reviewedBy&&x.reviewedAt))
 const recovered=originals.filter(x=>history.byId.get(x.id)?.recoveredBy)
 const priority=(x:Item)=>x.review!=='pending'?4:risk(x)?0:x.hold?1:x.audit==='inspect'?2:3
 const ordered=[...all].sort((a,b)=>priority(a)-priority(b)||b.created.localeCompare(a.created))
 const pending=ordered.filter(x=>x.review==='pending')
 const hidden=all.filter(risk)
 const lastPass=all.filter(x=>x.finalFramePass).length
 const accepted=all.filter(x=>x.review==='accepted')
 const filters:Record<string,(row:Item)=>boolean>={
  All:()=>true,Pending:x=>x.review==='pending',Holds:x=>x.hold,
  'Hidden risk':risk,Claimed:x=>hasClaim(x,now)&&x.claim?.userId===user.id,Decided:x=>x.review!=='pending'
 }
 if(linked.length||filter==='Linked attempts')filters['Linked attempts']=x=>history.byId.has(x.id)
 const filtered=ordered.filter(x=>filters[filter](x)&&[x.takeId,x.parentTakeId,x.reason,x.submittedBy,x.task.object,x.task.bin,label(x)].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
 const focus=pending.find(x=>!hasClaim(x,now)||x.claim?.userId===user.id)
 const clear=()=>{change('All');find('');more(20)}
 const scopeChange=(s:'real'|'demo')=>{setScope(s);selectBatch('');clear()}
 if(!data.items.length)return <div className="kw-blank panel">
   <div>
    <small>EMPTY PROJECT</small>
    <h2>Bring a batch into review</h2>
    {canSubmit?<><p>Submit a recording or rehearse on three synthetic transfers. Compare what the last image shows with what happened during the move.</p>
     <div className="kw-actions"><button disabled={busy||seeded} onClick={seed} className="primary"><FlaskConical/> Load three examples</button>
     <button disabled={busy} onClick={submit} className="secondary"><Upload/> Submit local take</button></div>
     <p className="kw-hint">Examples stay separate from production recordings and never enter a release.</p></>:
     <p>Ask an operator or owner to submit recordings to this project. Refresh to pick up new work.</p>}
   </div>
   <div className="kw-method">
    <div><ScanLine/><span><b>Recheck pixels</b><p>Rebuild trajectories on the station server.</p></span></div>
    <div><Eye/><span><b>Inspect the incident</b><p>Claim a take and document the decision.</p></span></div>
    <div><LockKeyhole/><span><b>Freeze a release</b><p>Keep an immutable local manifest of accepted recordings.</p></span></div>
   </div>
 </div>
 return <>
  <div className="kw-line kw-queue-actions">
   <div className="switch">
    <button aria-pressed={active==='real'} disabled={!recorded.length} className={active==='real'?'selected':''} onClick={()=>scopeChange('real')}>Recordings · {recorded.length}</button>
    <button aria-pressed={active==='demo'} disabled={!demo.length} className={active==='demo'?'selected':''} onClick={()=>scopeChange('demo')}>Simulations · {demo.length}</button>
   </div>
   {canSubmit&&<div className="kw-actions">
    {!seeded&&<button disabled={busy} className="secondary" onClick={seed}><FlaskConical/> Load three examples</button>}
    <button disabled={busy} className="primary" onClick={submit}><Upload/> Submit local take</button></div>}
  </div>
  {choices.size>0&&<div className="kw-line kw-queue-actions">
    <select aria-label="Project batch" value={current} disabled={busy} onChange={e=>{selectBatch(e.target.value);clear()}}>
      <option value="">All {active==='demo'?'simulations':'recordings'} · {source.length}</option>
      {[...choices].map(([id,n])=><option key={id} value={id}>Batch {nice(id)} · {quantity(n,'take')}</option>)}
    </select>
    {current&&<span className="kw-mono">{all.length-pending.length} of {all.length} reviewed in this selection</span>}
  </div>}
  <div className="kw-risk">
   <div>
    <small>{active==='demo'?'SIMULATION · EXCLUDED FROM RELEASES':'RECORDINGS · FULL TRACE CHECK'}</small>
    <h2>{hidden.length?quantity(hidden.length,'held take')+' looked correct at the end':pending.length?quantity(pending.length,'take')+' awaiting review':'All decisions recorded'}</h2>
    <p>{hidden.length?'The object ends in the correct bin. Earlier motion or missing evidence still prevents approval.':lastPass?'No held take passed the final-frame check in this selection.':'No final placement passed the last-frame check.'}</p>
    {focus&&<button className="kw-focus" disabled={busy} onClick={()=>open(focus.id)}>{risk(focus)?'Inspect hidden risk':'Inspect next take'} <ArrowRight/></button>}
   </div>
   <div className="kw-risk-bars">
    {[['Final frame passes',lastPass],['Full trace eligible',all.filter(x=>!x.hold).length],['Reviewer accepted',accepted.length]].map(([name,n])=>
     <div key={name}><div className="kw-line"><span>{name}</span><strong>{n} / {all.length}</strong></div><div><i style={{width:100*Number(n)/all.length+'%'}}/></div></div>)}
   </div>
  </div>
  <section className="panel kw-pad kw-queue">
   {!!originals.length&&<p className="kw-hint">Approved replacements · <b>{recovered.length} of {originals.length}</b> held or excluded originals with a linked retry{current?' in this batch. Replacements can come from anywhere in this project.':'.'}</p>}
   <div className="kw-line">
    <h3>Triage queue <span className="kw-count">{filtered.length}</span></h3>
    <input aria-label="Search project takes" placeholder="Find ID, person or issue" type="search" value={search} onChange={e=>{find(e.target.value);more(20)}}/>
   </div>
   <div className="kw-filters">{Object.entries(filters).map(([k,p])=><button key={k} aria-pressed={k===filter} onClick={()=>{change(k);more(20)}}>{k==='Claimed'?'My claims':k} <span>{all.filter(p).length}</span></button>)}</div>
   <div className="kw-row kw-columns" aria-hidden="true"><span>TAKE</span><span>TRANSFER</span><span>FINAL FRAME</span><span>FULL TRACE</span><span>TEAM REVIEW</span><span/></div>
   {filtered.slice(0,count).map(x=><button className="kw-row kw-entry" key={x.id} disabled={busy} onClick={()=>open(x.id)}>
    <span><strong>{nice(x.takeId)}</strong><span>{x.submittedBy}</span>{x.batchRef&&<span>Clip {x.batchRef.item} / {x.batchRef.total}</span>}
     {history.byId.has(x.id)?<span>{x.parentTakeId?'Retry of '+nice(x.parentTakeId):history.byId.get(x.id)?.recoveredBy?'Replacement approved':'Original'}</span>:
       x.parentTakeId&&<span title={history.invalid.get(x.id)}>Unlinked retry</span>}</span>
    <TaskLine task={x.task}/>
    <span className="kw-final">{x.finalFramePass?'Pass':'Hold'}</span>
    <span className={'kw-result '+(x.hold?'kw-held':'')}><strong>{label(x)}</strong><span>{x.hold?x.reason||x.result.reason:titles[x.result.status]}</span></span>
    <span><strong className={'kw-badge '+(x.review==='pending'&&x.hold?'kw-held':'')}>{verdict(x)}</strong>
      <span>{x.review!=='pending'?x.reviewedBy:hasClaim(x,now)?'With '+x.claim!.name:'Unclaimed'}</span></span>
    <ChevronRight/>
   </button>)}
   {!filtered.length&&<div className="kw-zero"><p>No takes match this filter.</p><button className="secondary" onClick={clear}>Reset filters</button></div>}
   {filtered.length>count&&<button className="sub" onClick={()=>more(count+20)}>Show more · {filtered.length-count} remaining</button>}
  </section>
 </>
}

type Action='claim'|'release'|'accepted'|'excluded'
type RetryFlow={replacement?:{projectId:string,takeId:string},retry?:(item:Item)=>void}
export function ReviewDetail({record,events,busy,user,job,act,back,refresh,sample=false,items,open,retry}:{
 items?:Item[],open?:(id:string)=>void,retry?:RetryFlow['retry']
 record:Detail,events:TeamEvent[],user:User,act:(a:Action,note?:string)=>void,back:()=>void,refresh:()=>void,sample?:boolean
}&Base){
 const {take,report}=record
 // Older workspaces can contain reviews that predate instruction checks.
 // Preserve the original decision and show the current hold on inspection.
 const conflict=instructionConflict(take.command)
 const item=conflict?{...record.item,hold:true,reason:'Instruction check failed. '+conflict}:record.item
 const now=useNow(),mine=hasClaim(item,now)&&item.claim?.userId===user.id
 const [note,write]=useState(''),[save,prepare]=useState(false)
 const canLeave=React.useCallback(()=>!mine||confirm((note.trim()?'Discard the unsaved note? ':'Leave this review? ')+'Your claim will stay active until it expires.'),[mine,note])
 const visitAttempt=React.useCallback((id:string)=>{if(canLeave())open?.(id)},[canLeave,open])
 const decoded=report.continuity?.decoded,recorded=report.continuity?.recorded
 const issue=(decoded&&(!recorded||recorded.severity==='inspect'&&decoded.severity==='discrepancy')?decoded:recorded)??null
 const focus=issue?.at??(take.result.status==='ready'?report.findings[0]?.at:undefined)??take.result.onset
 const windowMs=useMemo(()=>eventWindow(take.samples,focus,issue?.through??Math.max(focus,take.result.at)),[take,focus,issue])
 const preview=useMemo(()=>{
  if(issue?.kind==='movement'||issue?.kind==='exit')
   return excursionFrame(take.samples,'both',take.result.at,focus,windowMs.end)
  if(take.result.status==='block')return excursionFrame(take.samples,other(take.command.task.object),0,focus,windowMs.end)
  return focus
 },[take,focus,windowMs,issue])
 const [compare,split]=useState(sample&&item.hold&&item.finalFramePass)
 const [at,seek]=useState(compare?preview:focus),[playing,play]=useState(false),[hide,toggle]=useState(false),[loop,repeat]=useState(false)
 const end=take.samples.at(-1)!.t
 const point=frameIndex(take.samples,at)
 const slider=useRef<HTMLInputElement>(null)
 function inspect(ms:number){
  go(ms)
  slider.current?.focus({preventScroll:true})
  slider.current?.closest('section')?.scrollIntoView({block:'center'})
 }
 function go(n:number){play(false);repeat(false);seek(Math.max(0,Math.min(n,end)))}
 function start(){
  if(playing){go(at);return}
  if(at>=end)seek(0)
  play(end>0)
 }
 function replay(){
  if(loop){go(at);return}
  seek(windowMs.start);repeat(true);play(true)
 }
 function keys(e:React.KeyboardEvent<HTMLInputElement>){
   if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||e.nativeEvent.isComposing)return
   const v=playerKey(e.key,take.samples,at,focus,take.result.at)
   if(v===undefined)return
   e.preventDefault()
   if(typeof v==='number')go(v)
   else if(!e.repeat)v==='play'?start():replay()
 }
 useEffect(()=>{
  if(!playing)return
  const start=performance.now()
  let id=0
  function tick(){
   const elapsed=performance.now()-start
   if(loop)seek(loopTime(windowMs,elapsed*.5))
   else if(at+elapsed>=end){go(end);return}
   else seek(at+elapsed)
   id=requestAnimationFrame(tick)
  }
  id=requestAnimationFrame(tick)
  return ()=>cancelAnimationFrame(id)
 },[playing,loop,windowMs,end])
 const description='Frame '+(point+1)+' of '+take.samples.length+' at '+time(take.samples[point].t)
 const lease=hasClaim(item,now)?Math.min(600,Math.max(0,Math.ceil((Date.parse(item.claim!.expires)-now)/1000))):0
 const remaining=Math.floor(lease/60)+'m '+String(lease%60).padStart(2,'0')+'s'
 return <>
 <div className="kw-line kw-back">
  <button disabled={busy} onClick={back} className="sub"><ArrowLeft/> Queue</button>
  <span className="kw-mono">{item.simulated?'SIMULATION':'RECORDING'} · {nice(item.takeId)} · V{item.version}</span>
  <button disabled={busy} onClick={refresh} className="sub"><RefreshCw/> Refresh review</button>
 </div>
 <div className="kw-detail">
  <div>
   <section className="panel visual">
    <div className="row head"><h3>Motion evidence</h3>
     <div className="compare-actions">
      <button className={'sub '+(compare?'active':'')} aria-pressed={compare} disabled={take.samples.length<2} onClick={()=>{
       if(!compare)go(preview)
       split(!compare)
      }}><Columns2/> {compare?'Single view':'Compare ending'}</button>
      <button className="sub" aria-pressed={!hide} onClick={()=>toggle(!hide)}><ScanLine/> {hide?'Show tracks':'Hide tracks'}</button>
     </div>
    </div>
    {compare?<EvidenceComparison c={take} t={at} hidden={hide} state={item.hold?'Hold':item.audit==='inspect'?'Inspect':'Ready'} lastPass={item.finalFramePass}/>:<Evidence c={take} t={at} hidden={hide}/>}
    <div className="controls">
     <button className="icon play" onClick={start} aria-label={playing?'Pause motion':'Play motion'}>{playing?<Pause/>:<Play/>}</button>
     <button className="icon" onClick={()=>go(stepTime(take.samples,at,-1))} aria-label="Step back"><StepBack/></button>
     <button className="icon" onClick={()=>go(stepTime(take.samples,at,1))} aria-label="Step forward"><StepForward/></button>
     <input ref={slider} aria-label="Review motion" aria-valuetext={description} type="range" min={0} max={end||1} value={at} onChange={e=>go(+e.target.value)} onKeyDown={keys}/>
     <span className="kw-mono">{time(at)}</span>
    </div>
    <div className="kw-actions kw-jump">
     <button className="sub" onClick={()=>go(focus)}>{item.hold?'Incident':item.audit==='inspect'?'Check frame':'Settling begins'} · {time(focus)}</button>
     <button className="sub" onClick={()=>go(end)}>Final frame</button>
     <button className="sub" aria-pressed={loop} onClick={replay}><RotateCcw/> {loop?'Stop loop':'Loop at ½×'}</button>
    </div>
    <Timeline c={take} t={at} setT={go} outcome={take.result} issue={issue} keyboard={keys} description={description}/>
   </section>
   <div className="panel kw-pad kw-checks">
    <div className="kw-line"><h3><ShieldCheck size={17}/> {sample?'Pixel measurements':'Server recheck'}</h3><small>{report.frames.length} FRAMES</small></div>
    <div className="kw-check-grid">
     <span>First pixel decision<b>{report.replay.status==='ready'?'Placement at '+time(report.replay.at):titles[report.replay.status]}</b></span>
     {report.replay.status==='ready'&&<span>After placement<b>{issue?(issue.severity==='discrepancy'?'Hold':'Inspect')+' at '+time(issue.at):
        report.frames.at(-1)!.sample.t>report.replay.at?'No later change':'No later frames'}</b></span>}
     {report.replay.status==='ready'&&<span>Full visual audit<b>{report.level==='discrepancy'?'Hold':cap(report.level)}</b></span>}
     <span>Box conflicts<b>{report.conflicts} frames</b></span>
     <span>Camera alignment<b>{cap(report.registration.state)}</b></span>
     <span>Stress tests<b>{report.stable} / {report.profiles.length} agree</b></span>
    </div>
    {report.findings.map((f,i)=><button key={i} className="kw-finding" onClick={()=>go(f.at)}><span>{time(f.at)}</span>{f.reason}</button>)}
    {!report.findings.length&&<p>{item.hold&&report.replay.status!=='ready'?'The second measurement confirms the motion that triggered the hold.':'Replay and recorded positions agree within tolerance. Check the visible motion against the task before signing off.'}</p>}
    {!sample&&<details><summary>Evidence file and checksum</summary>
     <p>Submitted by {item.submittedBy} · {date(item.created)}</p><small>SUBMISSION SHA-256</small><code>{item.sha256}</code>
     <p>The submission checksum covers evidence before team review. A release references the reviewed bundle, including the final note and decision.</p>
     <p>The downloaded bundle may include private images, instructions and notes. Keep it with authorized reviewers.</p>
     {save?<div className="kw-actions"><button className="secondary" disabled={busy} onClick={()=>job('Verifying evidence',async()=>{
      const {bundle}=await team('bundle',{id:item.id})
      download(item.id+'.kinetic.json',bundle);prepare(false)
     })}><Download/> Save private evidence</button><button className="sub" onClick={()=>prepare(false)}>Cancel</button></div>:<button className="secondary" disabled={busy} onClick={()=>prepare(true)}><Download/> Download evidence</button>}
    </details>}
   </div>
   {!sample&&items&&open&&<RetakeCard record={record} items={items} busy={busy} open={visitAttempt}/>}
  </div>
  <div className="kw-stack">
   <aside className="panel kw-pad kw-stack">
    <div className="kw-line"><small>SUBMITTED TASK</small><span className="kw-mono">{take.command.source}</span></div>
    {take.batch&&<span className="kw-mono">BATCH {nice(take.batch.id)} · CLIP {take.batch.item} OF {take.batch.total}</span>}
    <h3>{take.command.text}</h3>
    {take.command.gloss&&<p>{take.command.gloss}</p>}
    <TaskLine task={take.command.task}/>
    <div className={'kw-verdict '+(item.hold?'kw-held':'')}>
     <div className="kw-line"><small>FINAL FRAME · {item.finalFramePass?'PASS':'HOLD'}</small>{item.hold?<TriangleAlert size={17}/>:<Check size={17}/>}</div>
     <h2>{label(item)}</h2>
     <p>{item.reason||item.result.reason}</p>
    </div>
    {sample?<p className="kw-hint">{item.hold?
     'Compare the incident with the final frame. Loop at half speed to check what happened between them.':
     'Play the transfer. Check that only red moved and that it stayed in blue.'}</p>:
     item.simulated&&<p className="kw-hint">Simulation only. Approval does not add this example to a release.</p>}
    {item.review!=='pending'?<div className="kw-signed">
     <small>TEAM DECISION</small><h3>{cap(item.review)} by {item.reviewedBy}</h3>
     {item.reviewedAt&&<p>{date(item.reviewedAt)}</p>}<p>{item.note}</p>
    </div>:user.role==='operator'?<p>Awaiting a reviewer. Operators can inspect evidence and submit new takes.</p>:mine?<>
     <div className="kw-line"><b>Claimed by you</b><span className="kw-mono"><Clock3 size={13}/> {remaining}</span></div>
     {sample?<p>{item.hold?'The server hold blocks approval. Exclude this take once you have checked the evidence.':
      'Would you keep the whole demonstration for training?'}</p>:<>
      <label>Decision note {item.audit==='inspect'&&!item.hold?'· required for approval':'· optional'}<textarea maxLength={360} placeholder="What did you verify? Point to the relevant frame." value={note} onChange={e=>write(e.target.value)}/></label>
      <p className="kw-hint">Decisions are final. Include a relevant timestamp if possible.</p>
     </>}
     <div className="kw-actions">
      {!item.hold&&<button className="primary" onClick={()=>act('accepted',note.trim())} disabled={busy||(!sample&&item.audit==='inspect'&&!note.trim())}><Check/> Approve</button>}
      <button className="secondary kw-danger" onClick={()=>act('excluded',note.trim())} disabled={busy}><X/> Exclude</button>
     </div>
     <button className="sub" disabled={busy} onClick={()=>{write('');act('release')}}>Give up claim</button>
    </>:lease?<p>Claimed by {item.claim?.name} · {remaining} remaining. Refresh after the claim expires.</p>:<>
     <p>{sample?'Claim this take to record your choice.':'Reserve this take for ten minutes to record a decision.'}{item.hold?' The server hold blocks approval.':''}</p>
     <button className="primary" disabled={busy} onClick={()=>act('claim')}><FileCheck2/> Claim review</button>
    </>}
   </aside>
   {!sample&&retry&&user.role!=='reviewer'&&(item.hold||item.review==='excluded')&&<div className="panel kw-pad kw-stack">
    <h3>Collect another attempt</h3>
    <p>Start with the same colors and a fresh instruction. Only the task and link carry over. Review the recording before sharing it here.</p>
    <button className="secondary" disabled={busy} onClick={()=>{if(canLeave())retry(item)}}><Plus/> Record replacement</button>
   </div>}
   <div className="panel kw-pad kw-comparison">
    <CommandProof command={take.command} sample={sample}/>
    <TaskComparison take={take} report={report} inspect={inspect}/>
   </div>
   <Activity events={events.filter(e=>e.itemId===item.id)} items={[item]} busy={busy}/>
  </div>
 </div>
 </>
}

type BoardProps={user:User,takes:QueueEntry[],leave:()=>void,handoff:string}&Base&RetryFlow
function Board({user,takes,leave,job,busy,handoff,retry,replacement}:BoardProps){
 const [projects,store]=useState<Project[]>()
 const [projectId,choose]=useState(replacement?.projectId??'')
 const [page,pageTo]=useState<Menu>((handoff||replacement)&&user.role!=='reviewer'?'submit':'queue')
 const [batch,selectBatch]=useState('')
 const [scope,setScope]=useState<'real'|'demo'>('real')
 const [data,save]=useState<Snapshot>()
 const [detail,set]=useState<Detail>()
 const [message,say]=useState('')
 const owner=user.role==='owner'
 const project=projects?.find(x=>x.id===projectId)
 const home=useRef<HTMLDivElement>(null)
 const top=()=>{if((home.current?.getBoundingClientRect().top??0)<-30)home.current?.scrollIntoView({block:'start'})}
 function move(next:Menu){set(undefined);pageTo(next);say('');top()}
 async function load(target=projectId){
  const {projects:all}=await team('projects')
  const next=all.find(x=>x.id===target)||all[0]
  const list=next?await team('list',{projectId:next.id}):undefined
  store(all);choose(next?.id||'');save(list)
  return list
 }
 useEffect(()=>{job('Opening projects',async()=>{await load()})},[])
 function switchProject(id:string){
  job('Opening project',async()=>{
   await load(id)
   move(page==='submit'?'submit':'queue');setScope('real');selectBatch('')
  })
 }
 function batchQueue(id:string){
  const group=data?.items.filter(x=>x.batchRef?.id===id)??[]
  selectBatch(id)
  setScope(group.length&&group.every(x=>x.simulated)?'demo':'real')
  move('queue')
 }
 function refresh(){
  job('Refreshing workspace',async()=>{
   const next=await load()
   if(detail&&next?.items.some(x=>x.id===detail.item.id))set(await team('open',{id:detail.item.id}))
   else set(undefined)
   say('')
  })
 }
 function create(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault()
  const name=String(new FormData(e.currentTarget).get('name')).trim()
  job('Creating project',async()=>{
   const {project:p}=await team('create',{name})
   await load(p.id)
   move(handoff?'submit':'queue');setScope('real');selectBatch('')
  })
 }
 function open(id:string){
  job('Verifying recording and report',async()=>{
    const record=await team('open',{id})
    if(record.item.projectId!==projectId)throw Error('This take belongs to another project.')
    set(record);say('');pageTo('queue');top()
  })
 }
 function seed(){
  job('Rendering and rechecking three examples',async()=>{
   await team('seed',{projectId})
   await load()
   move('queue');setScope('demo');selectBatch('')
   say('Three synthetic takes are ready. Inspect a hidden risk, then compare it with a clean transfer.')
  })
 }
 function submit(id:string){
  job('Checking the submission on this station',async()=>{
    const take=await readTake(id)
    const {ids}=await team('submit',{projectId,bundle:await pack(take)})
    const next=await load()
    move('queue');setScope(take.origin==='camera'||take.origin==='video'?'real':'demo');selectBatch('')
    const item=next?.items.find(x=>x.id===ids[0])
    say('Submitted '+nice(take.id)+' for review. '+(item?.hold?'The station found a hold.':'A reviewer can now claim it.'))
  })
 }
 function act(a:Action,note=''){
  if(!detail)return
  const {id,version}=detail.item
  const edit=a==='claim'||a==='release'
  job(edit?a==='claim'?'Reserving review':'Returning claim':'Recording decision',async()=>{
   const {item}=edit?await team(a,{id,version}):await team('decide',{id,version,verdict:a,note})
   // Avoid repeating a successful mutation when a subsequent read fails.
   set({...detail,item})
   save(old=>old&&{...old,items:old.items.map(row=>row.id===id?item:row)})
   if(!edit)say(item.simulated?'Simulation decision recorded. This take stays out of releases.':'Team decision recorded for '+nice(item.takeId)+'.')
   else say('')
   const list=await load()
   const latest=list?.items.find(row=>row.id===id)
   if(latest)set({...detail,item:latest})
  })
 }
 function freeze(){
  job('Checking accepted evidence and freezing the manifest',async()=>{
   const {release}=await team('publish',{projectId})
   await load()
   say('Manifest '+nice(release.id)+' frozen locally with '+quantity(release.count,'recording')+'.')
  })
 }
 function quit(){
  job('Signing out',async()=>{
    try{await team('logout')}finally{setTeamToken('');leave()}
  })
 }
 const currentName=project?.name??'Station workspace'
 return <div ref={home}>
  <div className="kw-line kw-top">
   <div className="kw-actions">
    {project&&<select disabled={busy} aria-label="Workspace project" value={project.id} onChange={e=>switchProject(e.target.value)}>
     {projects!.map(x=><option value={x.id} key={x.id}>{x.name} · {x.pending} pending</option>)}
    </select>}
    {owner&&project&&<button className="secondary" disabled={busy} onClick={()=>move('new')}><FolderPlus/> New project</button>}
   </div>
   <div className="kw-actions">
    <span className="kw-role">{user.name} · {cap(user.role)}</span>
    {owner&&<button disabled={busy} className="sub" onClick={()=>move(page==='team'?'queue':'team')}><Users/> {page==='team'?'Close team':'Manage team'}</button>}
    <button className="sub" disabled={busy} onClick={quit}><LogOut/> Sign out</button>
   </div>
  </div>
  {detail?null:project&&data?<div className="kw-line kw-tabs">
   <div className="kw-actions">
    <button disabled={busy} aria-current={page==='queue'?'page':undefined} onClick={()=>move('queue')}>Queue <span>{data.items.length}</span></button>
    <button disabled={busy} aria-current={page==='events'?'page':undefined} onClick={()=>move('events')}>Activity</button>
    <button disabled={busy} aria-current={page==='releases'?'page':undefined} onClick={()=>move('releases')}>Releases <span>{data.releases.length}</span></button>
   </div>
   <button className="sub" disabled={busy} onClick={refresh}><RefreshCw/> Refresh</button>
  </div>:null}
  {message&&<p role="status" className="kw-success">{message}</p>}
  {page==='team'&&owner?<Members busy={busy} job={job}/>:!projects?
   (!busy&&<button className="secondary" onClick={refresh}>Retry project list</button>):
   owner&&(!projects.length||page==='new')?<div className="panel kw-create"><div>
    <small>PROJECT SETUP</small>
    <h2>{projects.length?'New project':'Create your first project'}</h2>
    <p>Group demonstrations by task or collection run. Reviewers can investigate the full trace before a release.</p>
    <form className="kw-stack" onSubmit={create}>
     <label>Project name<input name="name" autoComplete="off" minLength={2} required maxLength={80} placeholder="Tabletop sorting · Run 01"/></label>
     <div className="kw-actions"><button className="primary" disabled={busy}><Plus/> Create project</button>
      {!!projects.length&&<button type="button" className="sub" onClick={()=>move('queue')}>Cancel</button>}</div>
    </form>
   </div>
   <div className="kw-method">
    <div><Layers/><span><b>One queue per project</b><p>Camera recordings and simulations stay in separate views.</p></span></div>
    <div><Users/><span><b>One reviewer per claim</b><p>Members reserve work for ten minutes at a time.</p></span></div>
    <div><ShieldCheck/><span><b>Server verification</b><p>Every submission is checked again on this station.</p></span></div>
   </div></div>:
   !project||!data?<div className="panel kw-pad kw-zero"><h3>No projects yet</h3><p>Ask the owner to create one on this station.</p><button className="secondary" onClick={refresh}>Refresh projects</button></div>:
   detail?<ReviewDetail key={detail.item.id} record={detail} events={data.events} busy={busy} user={user} job={job} act={act} back={()=>move('queue')} refresh={refresh} items={data.items} open={open} retry={retry}/>:
   page==='submit'&&user.role!=='reviewer'?<Submit key={project.id} takes={takes} project={project} busy={busy} submit={submit} items={data.items} job={job} reload={load} open={open} initial={handoff} queue={batchQueue}
    selected={replacement?.projectId===project.id&&!data.items.some(x=>x.takeId===replacement.takeId)?replacement.takeId:undefined}/>:
   page==='events'?<Activity events={data.events} items={data.items} open={open} busy={busy}/>:
   page==='releases'?<Releases key={project.id} projectId={project.id} open={open} data={data} owner={owner} freeze={freeze} busy={busy} job={job}/>:
   <Queue key={project.id} seeded={project.seeded} data={data} user={user} busy={busy} seed={seed} submit={()=>move('submit')} open={open} scope={scope} setScope={setScope} batch={batch} selectBatch={selectBatch}/>}
  <div className="kw-foot"><span><LockKeyhole size={13}/> Stored on this station</span><span>{currentName}</span></div>
 </div>
}

export function Workspace({takes,handoff='',retry,replacement}:{takes:QueueEntry[],handoff?:string}&RetryFlow){
 const [session,set]=useState<Session>()
 const [label,work]=useState('')
 const [failure,fail]=useState('')
 const locked=useRef(false),alive=useRef(true)
 const alert=useRef<HTMLDivElement>(null)
 const busy=!!label
 const job:Job=(name,fn)=>{
  if(locked.current)return
  locked.current=true;work(name);fail('')
  void fn().catch((e:unknown)=>{
    if(!alive.current)return
    if(e instanceof TeamError&&e.status===401){
      set(s=>s&&{...s,user:null})
    }
    fail(e instanceof TeamError?e.message:e instanceof Error?e.message:'Operation failed. Refresh the workspace and try again.')
  }).finally(()=>{
   locked.current=false
   if(alive.current)work('')
  })
 }
 function load(){
  job('Connecting to the local station',async()=>{
    const value=await team('status')
    if(!value.user)setTeamToken('')
    set(value)
  })
 }
 useEffect(()=>{alive.current=true;load();return ()=>{alive.current=false}},[])
 useEffect(()=>{if(failure)alert.current?.scrollIntoView({block:'nearest'})},[failure])
 return <section className="kw" aria-label="Team workspace">
  {failure&&<div className="notice kw-line" ref={alert} role="alert">
    <span>{failure}</span><button onClick={()=>fail('')} className="icon" aria-label="Dismiss workspace error"><X/></button>
  </div>}
  {busy&&<div role="status" className="kw-busy"><RefreshCw size={15}/> {label}…</div>}
  {!session?.available?(!busy&&<div className="panel kw-pad kw-zero"><h3>Workspace unavailable</h3>
   <p>Open Kinetic from the local station server, then reconnect.</p>
   <button className="secondary" onClick={load}>Reconnect</button></div>):
   session.user?<Board key={session.user.id} user={session.user} takes={takes} handoff={handoff} retry={retry} replacement={replacement} leave={()=>set({...session,user:null})} busy={busy} job={job}/>:
   <Access initialized={session.initialized} enter={user=>set({...session,initialized:true,user})} busy={busy} job={job}/>}
 </section>
}
export default Workspace
