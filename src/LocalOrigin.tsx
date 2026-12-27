import {useEffect,useRef} from 'react'
import {createPortal} from 'react-dom'
import {CheckCircle2,Download,X} from 'lucide-react'
import {download} from './archive.ts'
import {Command,downloadConverter} from './SnapshotDialog.tsx'
import type {Field} from './field.ts'

export function LocalOrigin({field,close}:{field:Field,close:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null)
 useEffect(()=>{
  const el=dialog.current!
  el.showModal()
  return ()=>el.close()
 },[])
 const p=field.pack,local=p.local!
 const stats=[
  ['metadata','Index and metadata'],
  ['telemetry','Robot samples'],
  ['video','Camera recordings']
 ].map(([kind,label])=>{
  const files=local.inputs.filter(i=>i[0]===kind)
  return {kind,label,files:files.length,bytes:files.reduce((n,f)=>n+f[1],0)}
 })
 const bytes=(n:number)=>n<1024*1024?Math.ceil(n/1024)+' KiB':(n/1048576).toFixed(1)+' MiB'
 const clips=p.episodes.length*p.cameras.length
 function save(){
  const record={version:'kinetic.source-receipt.v1',revision:p.revision,fieldSha256:field.manifestHash,
   local,episodes:p.episodes.length,frames:p.frames,clips,
   ...(p.batch?{batch:{totalEpisodes:p.batch.totalEpisodes,totalFrames:p.batch.totalFrames}}:{})}
  download('kinetic-source-'+p.revision.slice(0,12)+'.json',JSON.stringify(record,null,2))
 }
 return createPortal(<dialog className="raw-plan ko-dialog" aria-label="Local source" ref={dialog} onCancel={close}>
  <div className="raw-head">
   <div><div className="raw-caption">Local source / LeRobot {p.format}</div><h2>{p.name}</h2></div>
   <button aria-label="Close local source" onClick={close}><X/></button>
  </div>
  <div className="ko-check"><CheckCircle2 size={20}/><div>
   <strong>Prepared files checked</strong>
   <span>{p.frames.toLocaleString('en-US')} rows · {p.episodes.length} episodes · {clips} camera {clips===1?'clip':'clips'}</span>
  </div></div>
  {p.batch&&<><p>Batch from a reported {p.batch.totalEpisodes.toLocaleString('en-US')} episodes and {p.batch.totalFrames.toLocaleString('en-US')} rows. Recheck the original snapshot to verify these totals.</p>
   <div className="batch-ids">Episode IDs {p.episodes.map(e=>e.id).join(', ')}</div></>}
  <p>The samples, camera index and clip checksums match the prepared manifest. The original files stay outside the project.</p>
  <div className="raw-sub"><h3>Original files</h3><span>{local.inputs.length} recorded hashes</span></div>
  <table><thead><tr><th>Input</th><th>Files</th><th>Size</th></tr></thead>
   <tbody>{stats.map(s=><tr key={s.kind}><td>{s.label}</td><td>{s.files}</td><td>{bytes(s.bytes)}</td></tr>)}</tbody>
  </table>
  <div className="raw-sub"><h3>Source ID</h3><span>SHA-256</span></div>
  <Command value={p.revision} label="source ID"/>
  <p>Compare this ID with the original snapshot. The separate manifest checksum ties review decisions to these prepared clips.</p>
  <details>
   <summary>Recheck against original recordings</summary>
   <p>Run from the folder containing field.py. Replace both paths with your folders. The converter reads the original files and the prepared clips without writing any files.</p>
   <Command value="python3 field.py ./snapshot --verify ./prepared" label="source verification command"/>
   <button onClick={downloadConverter}><Download/>Download field.py</button>
   <p>Prepared manifest SHA-256</p><Command value={field.manifestHash!} label="manifest checksum"/>
  </details>
  <div className="raw-foot"><span>Receipt includes hashes and counts only.</span><button onClick={save}><Download/> Download receipt</button></div>
 </dialog>,document.body)
}
