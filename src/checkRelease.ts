import {z} from 'zod'
import {digest,evidenceDigest,unpack,type Take} from './archive.ts'
import {requireContinuity} from './continuity.ts'
import {evaluate,policy} from './engine.ts'
import {auditSummary,type AuditReport} from './forensics.ts'

export const maxManifestBytes=16*1024*1024
export const maxTeamEvidenceBytes=32*1024*1024
export const maxTeamAuditBytes=1024*1024
export const maxTeamZipBytes=128*1024*1024
const validId=z.string().uuid(),sha=z.string().regex(/^[0-9a-f]{64}$/)
const row=z.strictObject({
  id:validId,takeId:validId,origin:z.enum(['camera','video']),
  task:z.strictObject({object:z.enum(['red','green']),bin:z.enum(['blue','gold'])}),
  decisionMs:z.number().int().nonnegative().max(policy.timeout),reviewedAt:z.iso.datetime(),
  evidenceSha256:sha,auditSha256:sha
})
// This order must match Projects.publish(). The server hashes JSON.stringify
// of this payload before appending the release digest.
const manifest=z.strictObject({
  version:z.literal('kinetic.release.v1'),policy:z.literal(policy.version),
  id:validId,projectId:validId,created:z.iso.datetime(),rows:z.array(row).min(1),
  sha256:sha
})
export type TeamManifest=z.infer<typeof manifest>
type Row=TeamManifest['rows'][number]
export type ReleaseReader=()=>Promise<string>
export type ReleaseFile={name:string,read:ReleaseReader}
type Replay=(take:Take)=>Promise<AuditReport>
type Options={expectSha256?:string,audits?:{files:readonly ReleaseFile[],recheck:Replay}}
const size=(s:string)=>new TextEncoder().encode(s).byteLength

export async function readRelease(raw:string,expectSha256?:string):Promise<TeamManifest>{
  if(raw.length>maxManifestBytes||size(raw)>maxManifestBytes)throw Error('Manifest exceeds 16 MiB.')
  try{
    const input=JSON.parse(raw)
    const parsed=manifest.parse(input)
    const {sha256,...payload}=parsed
    // This schema contains no free text or whitespace-bearing strings.
    // Compare against the original spelling so duplicate JSON keys, which
    // JSON.parse silently collapses, cannot shadow the checked values.
    if(JSON.stringify(parsed)!==raw.replace(/[ \t\r\n]/g,'')||await digest(JSON.stringify(payload))!==sha256)throw Error()
    if(expectSha256!==undefined&&(!/^[0-9a-fA-F]{64}$/.test(expectSha256)||expectSha256.toLowerCase()!==sha256))throw Error()
    const takes=new Set<string>(),hashes=new Set<string>()
    let previous=''
    for(const r of parsed.rows){
      // SQLite ORDER BY id uses binary order. Take IDs are a separate namespace.
      if(r.id<=previous||takes.has(r.takeId)||hashes.has(r.evidenceSha256))throw Error()
      takes.add(r.takeId);hashes.add(r.evidenceSha256);previous=r.id
    }
    return parsed
  }catch{throw Error('Invalid Team manifest. Check version, policy, order, uniqueness and checksum.')}
}

async function evidence(raw:string,simulations:ReadonlySet<string>,canonical:boolean){
  if(raw.length>maxTeamEvidenceBytes||size(raw)>maxTeamEvidenceBytes)throw Error()
  const t=await unpack(raw)
  if(t.review!=='accepted'||!t.reviewedAt||t.result.status!=='ready'||!t.audit||
    !t.clock||!t.frames||!['camera','video'].includes(t.origin)||t.command.source==='Fixture'||
    (t.command.check&&t.command.check.choice!=='supported')||
    (t.batch&&simulations.has(t.batch.sha256)))throw Error()
  requireContinuity(t)
  const sha256=await evidenceDigest(t)
  // unpack verifies the included checksum and replays the motion. Recheck the
  // canonical envelope too, rejecting extra fields dropped by nested schemas.
  if((canonical?raw:JSON.stringify(JSON.parse(raw)))!==JSON.stringify({version:policy.version,take:t,sha256}))throw Error()
  // Same source identity used by Projects.store(), including its trailing newline.
  const source=await digest(t.frames.join('\n')+'\n')
  return {take:t,sha256,source}
}

function matches(r:Row,t:Take,sha256:string){
  return r.takeId===t.id&&r.evidenceSha256===sha256&&r.origin===t.origin&&
    r.task.object===t.command.task.object&&r.task.bin===t.command.task.bin&&
    r.decisionMs===t.result.at&&r.reviewedAt===t.reviewedAt
}

export const auditScope='auditSha256 references the server report. The evidence bundle does not contain that report, so this check cannot independently verify it.'
const fullScope='Every matched audit requires the frozen report bytes and an identical local pixel replay from the evidence.'
export type TeamReleaseCheck=Awaited<ReturnType<typeof checkRelease>>

// Compare the entire report, including every measured box, finding, stress
// profile and registration value, against a fresh run of the station worker.
// No fields from the supplied report are used to initialize this measurement.
async function verifyPixels(t:Take,raw:string,recheck:Replay){
  const {audit,reviewedAt,...capture}=t
  const r=await recheck({...capture,review:'pending',note:''})
  if(JSON.stringify(r)!==raw||r.version!=='visual-audit-1'||r.id!==t.id||r.source!==t.origin||
    r.replay.status!=='ready'||JSON.stringify(r.reference)!==JSON.stringify(t.result)||
    JSON.stringify(auditSummary(r))!==JSON.stringify(audit)||
    r.frames.length!==t.samples.length||r.frames.some((f,i)=>f.sample.t!==t.samples[i].t)||
    r.level!==(r.findings.length?'inspect':'consistent')||r.findings.some(f=>f.severity!=='inspect')||
    (r.level==='inspect'&&!t.note.trim())||!r.continuity||r.registration.state==='shift')throw Error()
  const samples=r.frames.map(f=>f.sample)
  if(JSON.stringify(evaluate(samples,t.command.task,true))!==JSON.stringify(r.replay))throw Error()
  requireContinuity({...t,samples,result:r.replay})
}

// Index the actual directory listing, never opening a path from the manifest.
// A report can only satisfy the row whose item UUID is its exact basename.
function auditIndex(rows:Row[],{files,recheck}:NonNullable<Options['audits']>){
  const names=new Map(rows.map((r,i)=>[r.id+'.audit.json',i+1]))
  const byRow=new Map<number,{read:ReleaseReader,position:number}>()
  const duplicate:number[]=[],extra:number[]=[],invalid:number[]=[],changed:number[]=[]
  const hashes=new Set<string>(),checked=new Set<number>()
  for(const [i,file] of files.entries()){
    const index=names.get(file.name)
    if(!index)extra.push(i+1)
    else if(byRow.has(index))duplicate.push(i+1)
    else byRow.set(index,{read:file.read,position:i+1})
  }
  let matched=0
  async function verify(index:number,t:Take){
    const file=byRow.get(index)
    if(!file)return
    checked.add(index)
    try{
      const raw=await file.read()
      if(raw.length>maxTeamAuditBytes||size(raw)>maxTeamAuditBytes)throw Error()
      const hash=await digest(raw)
      if(hashes.has(hash))duplicate.push(file.position)
      hashes.add(hash)
      if(hash!==rows[index-1].auditSha256){changed.push(index);return}
      await verifyPixels(t,raw,recheck)
      matched++
    }catch{invalid.push(file.position)}
  }
  function result(){
    const missing:number[]=[],unpaired:number[]=[]
    for(let i=1;i<=rows.length;i++){
      if(!byRow.has(i))missing.push(i)
      else if(!checked.has(i))unpaired.push(i)
    }
    for(const a of [duplicate,invalid,changed])a.sort((a,b)=>a-b)
    return {
      ok:matched===rows.length&&!duplicate.length&&!extra.length,
      expected:rows.length,examined:files.length,matched,
      missing:missing.length,changed:changed.length,duplicate:duplicate.length,extra:extra.length,
      invalid:invalid.length,unpaired:unpaired.length,
      manifestRows:{missing,changed,unpaired},auditPositions:{duplicate,extra,invalid}
    }
  }
  return {verify,result}
}

/** Check readers sequentially. Results contain counts and 1-based positions only. */
export async function checkRelease(raw:string,entries:readonly (ReleaseReader|ReleaseFile)[],
  simulations:ReadonlySet<string>=new Set(),options:Options={}){
  const release=await readRelease(raw,options.expectSha256)
  const audits=options.audits&&auditIndex(release.rows,options.audits)
  const expected=new Map(release.rows.map((r,i)=>[r.takeId,{row:r,index:i+1}]))
  const names=new Set(release.rows.map(r=>r.id+'.kinetic.json'))
  const seen=new Set<string>(),sources=new Set<string>()
  const changed:number[]=[],duplicate:number[]=[],extra:number[]=[],invalid:number[]=[]
  let matched=0
  for(const [i,file] of entries.entries()){
    try{
      const name=typeof file==='function'?undefined:file.name
      if(audits&&(!name||!names.has(name))){extra.push(i+1);continue}
      const read=typeof file==='function'?file:file.read
      const {take,sha256,source}=await evidence(await read(),simulations,!!audits)
      const repeated=seen.has(take.id)||sources.has(source)
      sources.add(source)
      if(repeated){duplicate.push(i+1);continue}
      seen.add(take.id)
      const entry=expected.get(take.id)
      if(!entry){extra.push(i+1);continue}
      if(!matches(entry.row,take,sha256)||(audits&&name!==entry.row.id+'.kinetic.json'))changed.push(entry.index)
      else{
        matched++
        await audits?.verify(entry.index,take)
      }
    }catch{invalid.push(i+1)}
  }
  const missing=[...expected.values()].filter(e=>!seen.has(e.row.takeId)).map(e=>e.index)
  changed.sort((a,b)=>a-b)
  const reports=audits?.result()
  const ok=matched===expected.size&&!invalid.length&&!duplicate.length&&!extra.length&&(!reports||reports.ok)
  return {
    version:'kinetic.release-check.v1' as const,
    ok,
    expected:expected.size,examined:entries.length,matched,
    missing:missing.length,changed:changed.length,duplicate:duplicate.length,extra:extra.length,invalid:invalid.length,
    manifestRows:{missing,changed},evidencePositions:{duplicate,extra,invalid},
    ...(options.expectSha256!==undefined?{manifestPinned:true}:{}),
    ...(reports?{audits:reports}:{}),
    auditVerified:!!reports&&ok,auditScope:reports?fullScope:auditScope
  }
}
