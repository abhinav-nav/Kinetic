import {z} from 'zod'
import {digest,evidenceDigest,unpack,type Take} from './archive.ts'
import {requireContinuity} from './continuity.ts'
import {policy} from './engine.ts'

export const maxManifestBytes=16*1024*1024
export const maxTeamEvidenceBytes=32*1024*1024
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
export type ReleaseReader=()=>Promise<string>
const size=(s:string)=>new TextEncoder().encode(s).byteLength

export async function readRelease(raw:string):Promise<TeamManifest>{
  if(raw.length>maxManifestBytes||size(raw)>maxManifestBytes)throw Error('Manifest exceeds 16 MiB.')
  try{
    const input=JSON.parse(raw)
    const parsed=manifest.parse(input)
    const {sha256,...payload}=parsed
    if(JSON.stringify(parsed)!==JSON.stringify(input)||await digest(JSON.stringify(payload))!==sha256)throw Error()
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

async function evidence(raw:string,simulations:ReadonlySet<string>){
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
  if(JSON.stringify(JSON.parse(raw))!==JSON.stringify({version:policy.version,take:t,sha256}))throw Error()
  // Same source identity used by Projects.store(), including its trailing newline.
  const source=await digest(t.frames.join('\n')+'\n')
  return {take:t,sha256,source}
}

function matches(r:TeamManifest['rows'][number],t:Take,sha256:string){
  return r.takeId===t.id&&r.evidenceSha256===sha256&&r.origin===t.origin&&
    r.task.object===t.command.task.object&&r.task.bin===t.command.task.bin&&
    r.decisionMs===t.result.at&&r.reviewedAt===t.reviewedAt
}

export const auditScope='auditSha256 references the server report. The evidence bundle does not contain that report, so this check cannot independently verify it.'
export type TeamReleaseCheck=Awaited<ReturnType<typeof checkRelease>>

/** Check readers sequentially. Results contain counts and 1-based positions only. */
export async function checkRelease(raw:string,entries:readonly ReleaseReader[],simulations:ReadonlySet<string>=new Set()){
  const release=await readRelease(raw)
  const expected=new Map(release.rows.map((r,i)=>[r.takeId,{row:r,index:i+1}]))
  const seen=new Set<string>(),sources=new Set<string>()
  const changed:number[]=[],duplicate:number[]=[],extra:number[]=[],invalid:number[]=[]
  let matched=0
  for(const [i,read] of entries.entries()){
    try{
      const {take,sha256,source}=await evidence(await read(),simulations)
      const repeated=seen.has(take.id)||sources.has(source)
      sources.add(source)
      if(repeated){duplicate.push(i+1);continue}
      seen.add(take.id)
      const entry=expected.get(take.id)
      if(!entry){extra.push(i+1);continue}
      if(!matches(entry.row,take,sha256))changed.push(entry.index)
      else matched++
    }catch{invalid.push(i+1)}
  }
  const missing=[...expected.values()].filter(e=>!seen.has(e.row.takeId)).map(e=>e.index)
  changed.sort((a,b)=>a-b)
  return {
    version:'kinetic.release-check.v1' as const,
    ok:matched===expected.size&&!invalid.length&&!duplicate.length&&!extra.length,
    expected:expected.size,examined:entries.length,matched,
    missing:missing.length,changed:changed.length,duplicate:duplicate.length,extra:extra.length,invalid:invalid.length,
    manifestRows:{missing,changed},evidencePositions:{duplicate,extra,invalid},
    auditVerified:false as const,auditScope
  }
}
