import {createHash,randomUUID} from 'node:crypto'
import {demoHashes} from './demoClips.ts'
import {isDeepStrictEqual} from 'node:util'
import type {DatabaseSync} from 'node:sqlite'
import {z} from 'zod'
import {validate,unpack,pack,type Take,type BatchSource} from '../src/archive.ts'
import {auditSummary,jpegSize,type AuditReport} from '../src/forensics.ts'
import {retryPreview} from '../src/retryPreview.ts'
import {requireContinuity} from '../src/continuity.ts'
import {instructionConflict} from '../src/instruction.ts'
import {finalFrame,policy} from '../src/engine.ts'
import type {TeamManifest} from '../src/checkRelease.ts'
import type {User,Project,Item,Event,Release,Snapshot,Responses} from '../src/workspaceApi.ts'
import {exampleTakes,recheck,RecheckError} from './recheck.ts'

const schema=`
CREATE TABLE IF NOT EXISTS kt_projects(
 id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE NOT NULL, created TEXT NOT NULL,
 seeded INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS kt_items(
 id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES kt_projects(id), take_id TEXT NOT NULL,
 source TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), version INTEGER NOT NULL,
 UNIQUE(project,take_id), UNIQUE(project,source)
) STRICT;
CREATE INDEX IF NOT EXISTS kt_items_by_project ON kt_items(project);
CREATE TABLE IF NOT EXISTS kt_pixels(
 id TEXT PRIMARY KEY REFERENCES kt_items(id), evidence TEXT NOT NULL, report TEXT NOT NULL,
 report_hash TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS kt_events(
 id INTEGER PRIMARY KEY, project TEXT NOT NULL REFERENCES kt_projects(id), at TEXT NOT NULL,
 actor TEXT NOT NULL, actor_id TEXT NOT NULL, action TEXT NOT NULL, item_id TEXT, detail TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS kt_events_by_project ON kt_events(project,id);
CREATE TABLE IF NOT EXISTS kt_releases(
 id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES kt_projects(id), snapshot TEXT NOT NULL,
 header TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(project,snapshot)
) STRICT;`
const uuid=z.string().uuid()
const byId=z.strictObject({id:uuid}),byProject=z.strictObject({projectId:uuid})
const retryPair=byId.extend({otherId:uuid})
const mutation=byId.extend({version:z.number().int().min(1)})
const decision=mutation.extend({verdict:z.enum(['accepted','excluded']),note:z.string().trim().max(360).default('')})
const sha=(s:string|Uint8Array)=>createHash('sha256').update(s).digest('hex')
const digest=(t:Take)=>sha(JSON.stringify({version:policy.version,take:t}))
const leaseMs=10*60*1000
const maxBytes=32*1024*1024
const submission=byProject.extend({bundle:z.string().min(1).max(maxBytes)})
const transfer=submission.extend({batchId:uuid,confirm:z.literal(true)})
const conflict='The queue changed. Refresh before reviewing this take.'
export class ProjectError extends Error{
 constructor(readonly status:number,message:string){super(message)}
}
function requireRole(user:User,...roles:User['role'][]){
 if(!roles.includes(user.role))throw new ProjectError(403,'Your workspace role does not permit this action.')
}
async function readSubmission(bundle:string){
 try{
  if(Buffer.byteLength(bundle)>maxBytes)throw Error()
  const t=await unpack(bundle)
  if(JSON.stringify(JSON.parse(bundle).take)!==JSON.stringify(t))throw Error()
  return t
 }catch{throw new ProjectError(422,'Evidence failed the checksum, schema or motion replay check.')}
}
function capture(t:Take){
 return validate({...t,review:'pending',note:'',reviewedAt:undefined,audit:undefined})
}
// Reviewers only need the local batch ID and clip position in the queue.
// Source file digests stay in the evidence and the private duplicate index.
function batchRef(batch?:BatchSource|null){
 return batch?{id:batch.id,item:batch.item,total:batch.total}:undefined
}
function storedItem(item:Item,t:Take){
 // An explicit null means a known root. Only legacy rows omit the key.
 return JSON.stringify({...item,parentTakeId:t.parent??null,batchRef:undefined,_batch:t.batch??null})
}
function ensureRealProvenance(t:Take){
 if(t.origin==='test'||t.origin==='fixture')return
 if(t.command.source==='Fixture'||!t.clock)throw new ProjectError(422,'Use an original recording with a source clock.')
 if(t.batch&&demoHashes().has(t.batch.sha256))
  throw new ProjectError(422,'A bundled demonstration must stay marked as a simulation.')
}
function sourceDigest(t:Take){
 if(t.scene)return sha(JSON.stringify([t.scene,t.command.task,t.samples]))
 const hash=createHash('sha256')
 for(const f of t.frames??[])hash.update(f).update('\n')
 return hash.digest('hex')
}
function checkApproval(t:Take,report:AuditReport){
 if(t.result.status!=='ready'||report.level==='discrepancy'||report.replay.status!=='ready')
  throw new ProjectError(422,'This evidence is held. Exclude it and collect a replacement.')
 if(report.level==='inspect'&&!t.note.trim())throw new ProjectError(422,'Explain the flagged evidence in a reviewer note.')
 const conflict=instructionConflict(t.command)
 if(conflict)throw new ProjectError(422,'Instruction check failed. '+conflict)
 try{requireContinuity(t);validate(t)}catch{throw new ProjectError(422,'This recording cannot be approved under the current motion policy.')}
}
type Prepared={evidence:Take,report:AuditReport,source:string,captureSha256:string}
type Checked={item:Item,take:Take,report:AuditReport}
// Freeze and export use the same eligibility checks. A later approval may
// create a different release, but it must never change an earlier row.
function approvedRow({item,take:t,report}:Checked,project:string):TeamManifest['rows'][number]{
 if(item.projectId!==project||item.hold||item.simulated||item.review!=='accepted'||
    !item.reviewedAt||!item.reviewedBy||item.origin!==t.origin||
    (t.origin!=='camera'&&t.origin!=='video')||t.review!=='accepted'||
    report.source!==t.origin||report.frames.length!==t.samples.length||
    !isDeepStrictEqual(report.reference,t.result))throw new ProjectError(409,conflict)
 ensureRealProvenance(t)
 checkApproval(t,report)
 return {id:item.id,takeId:t.id,origin:t.origin,task:t.command.task,decisionMs:t.result.at,reviewedAt:item.reviewedAt,
  evidenceSha256:digest(t),auditSha256:sha(JSON.stringify(report))}
}
type Dependencies={audit:typeof recheck,examples:typeof exampleTakes,now:()=>number}
export class Projects{
 private readonly services:Dependencies
 private readonly legacy=new Map<string,{batch:BatchSource|null,parent:string|null}>()
 constructor(private db:DatabaseSync,options:Partial<Dependencies>={}){
  this.services={audit:recheck,examples:exampleTakes,now:Date.now,...options}
  db.exec(schema)
  for(const table of ['kt_pixels','kt_events','kt_releases'])for(const verb of ['UPDATE','DELETE'])
   db.exec("CREATE TRIGGER IF NOT EXISTS "+table+"_"+verb+" BEFORE "+verb+" ON "+table+" BEGIN SELECT RAISE(ABORT,'Immutable record'); END;")
 }
 private time(){return new Date(this.services.now()).toISOString()}
 // Never wait for worker or network I/O while holding a write lock.
 private write<T>(fn:()=>T):T{
  this.db.exec('BEGIN IMMEDIATE')
  try{const result=fn();this.db.exec('COMMIT');return result}
  catch(error){this.db.exec('ROLLBACK');throw error}
 }
 private event(project:string,user:User,action:string,detail:string,item:string|null=null){
  this.db.prepare('INSERT INTO kt_events(project,at,actor,actor_id,action,item_id,detail) VALUES(?,?,?,?,?,?,?)')
   .run(project,this.time(),user.name,user.id,action,item,detail)
 }
 private project(id:string){
  if(!this.db.prepare('SELECT id FROM kt_projects WHERE id=?').get(id))throw new ProjectError(404,'Project not found.')
 }
 private projects():Project[]{
  return this.db.prepare(`SELECT p.id,p.name,p.created,p.seeded,count(i.id) AS total,
   count(CASE WHEN json_extract(i.data,'$.review')='pending' THEN 1 END) AS pending
   FROM kt_projects p LEFT JOIN kt_items i ON p.id=i.project GROUP BY p.id ORDER BY p.created DESC,p.rowid DESC`)
   .all().map(row=>({...row,seeded:!!row.seeded})) as unknown as Project[]
 }
 private create(user:User,name:string){
  requireRole(user,'owner')
  return this.write(()=>{
   if(this.db.prepare('SELECT id FROM kt_projects WHERE name=?').get(name))throw new ProjectError(409,'A project already has this name.')
   const id=randomUUID(),created=this.time()
   this.db.prepare('INSERT INTO kt_projects(id,name,created) VALUES(?,?,?)').run(id,name,created)
   this.event(id,user,'created','Project created')
   return {project:{id,name,created,total:0,pending:0,seeded:false}}
  })
 }
 // Older rows have no compact retry or batch keys. Fetch just these scalar
 // references once per immutable record, without loading JPEGs into JS.
 private legacyRefs(id:string){
  let refs=this.legacy.get(id)
  if(!refs){
   const saved=this.db.prepare(`SELECT json_extract(evidence,'$.batch') AS batch,
    json_extract(evidence,'$.parent') AS parent FROM kt_pixels WHERE id=?`).get(id)
   if(!saved)throw new ProjectError(409,'Missing stored evidence.')
   refs={batch:saved.batch===null?null:JSON.parse(String(saved.batch)),parent:saved.parent===null?null:String(saved.parent)}
   this.legacy.set(id,refs)
  }
  return refs
 }
 private item(row:{data:unknown,version:unknown,id:unknown,project:unknown},original?:Take){
  const item=JSON.parse(String(row.data)) as Item&{_batch?:BatchSource|null}
  if(item._batch)item.batchRef=batchRef(item._batch)
  else delete item.batchRef
  delete item._batch
  if(item.version!==row.version||item.id!==row.id||item.projectId!==row.project)throw new ProjectError(409,'Invalid project metadata.')
  const parent=item.parentTakeId===undefined?
   (original?original.parent:item.batchRef?null:this.legacyRefs(item.id).parent):item.parentTakeId
  if(parent==null)delete item.parentTakeId
  else if(uuid.safeParse(parent).success)item.parentTakeId=parent
  else throw new ProjectError(409,'Invalid retry metadata.')
  if(item.claim&&Date.parse(item.claim.expires)<=this.services.now())item.claim=null
  return item
 }
 private list(project:string):Snapshot{
  this.project(project)
  const items=this.db.prepare('SELECT id,project,data,version FROM kt_items WHERE project=? ORDER BY rowid DESC').all(project)
   .map(row=>this.item({data:row.data,version:row.version,id:row.id,project:row.project}))
  const events=this.db.prepare('SELECT id,at,actor,action,item_id AS itemId,detail FROM kt_events WHERE project=? ORDER BY id DESC LIMIT 100')
   .all(project) as unknown as Event[]
  const releases=this.db.prepare('SELECT header FROM kt_releases WHERE project=? ORDER BY rowid DESC').all(project)
   .map(r=>JSON.parse(String(r.header)) as Release)
  return {items,events,releases}
 }
 private async prepare(t:Take,source?:string):Promise<Prepared>{
  ensureRealProvenance(t)
  const pending=capture(t)
  let report:AuditReport
  try{report=await this.services.audit(pending)}
  catch(e){if(e instanceof RecheckError)throw e;throw new ProjectError(422,'Server pixel check did not complete. Verify the saved pictures or retry when the station is idle.')}
  if(report.id!==pending.id||report.frames.length!==pending.samples.length||report.source!==pending.origin||
      JSON.stringify(report.reference)!==JSON.stringify(pending.result))throw new ProjectError(422,'The pixel report did not match the recording.')
  const evidence=validate({...pending,audit:auditSummary(report)})
  if(Buffer.byteLength(JSON.stringify(evidence))>maxBytes-4096)throw new ProjectError(413,'Evidence exceeds the workspace size limit.')
  return {evidence,report,source:source??sourceDigest(evidence),captureSha256:digest(pending)}
 }
 // Take and frame-sequence identity already have unique indexes. Check small
 // item metadata for a collision within this particular source batch too.
 private duplicate(project:string,t:Take,source:string){
  const byTake=this.db.prepare('SELECT id FROM kt_items WHERE project=? AND take_id=?').get(project,t.id)
  if(byTake)return String(byTake.id)
  const byFrames=this.db.prepare('SELECT id FROM kt_items WHERE project=? AND source=?').get(project,source)
  if(byFrames)return String(byFrames.id)
  const {batch}=t
  if(!batch)return
  const rows=this.db.prepare(`SELECT id,json_extract(data,'$._batch') AS metadata FROM kt_items
   WHERE project=? AND (json_extract(data,'$._batch.id')=? OR
    (json_type(data,'$._batch') IS NULL AND json_extract(data,'$.origin') IN ('video','test')))`)
  for(const row of rows.iterate(project,batch.id)){
   const id=String(row.id)
   let previous:BatchSource|null
   if(row.metadata!==null)previous=JSON.parse(String(row.metadata))
   else previous=this.legacyRefs(id).batch
   if(previous?.id===batch.id&&(previous.item===batch.item||previous.sha256===batch.sha256||previous.total!==batch.total))
    return id
  }
 }
 private store(project:string,user:User,{evidence:t,report,source,captureSha256}:Prepared){
  const id=randomUUID(),raw=JSON.stringify(report),simulated=t.origin==='fixture'||t.origin==='test'
  const disputed=instructionConflict(t.command)
  const item:Item={id,projectId:project,takeId:t.id,version:1,created:this.time(),submittedBy:user.name,
   origin:t.origin,simulated,task:t.command.task,source:t.command.source,result:t.result,audit:report.level,
   reason:disputed?'Instruction check failed. '+disputed:report.level==='discrepancy'||t.result.status==='ready'&&report.level==='inspect'
    ?report.findings[0]?.reason??t.result.reason:t.result.reason,
   hold:!!disputed||t.result.status!=='ready'||report.level==='discrepancy'||report.replay.status!=='ready',
   review:'pending',reviewedBy:null,reviewedAt:null,note:'',claim:null,sha256:digest(t),captureSha256,
   finalFramePass:finalFrame(t.samples.at(-1)!,t.command.task)}
  this.db.prepare('INSERT INTO kt_items(id,project,take_id,source,data,version) VALUES(?,?,?,?,?,1)')
   .run(id,project,t.id,source,storedItem(item,t))
  this.db.prepare('INSERT INTO kt_pixels(id,evidence,report,report_hash) VALUES(?,?,?,?)').run(id,JSON.stringify(t),raw,sha(raw))
  this.event(project,user,'submitted',(simulated?'Simulation':'Recording')+' · '+(item.hold?'held':item.audit==='inspect'?'inspect':'ready for review'),id)
  if(t.batch)item.batchRef=batchRef(t.batch)
  if(t.parent)item.parentTakeId=t.parent
  return item
 }
 private async submit(project:string,auth:()=>User,bundle?:string){
  requireRole(auth(),'operator','owner')
  this.project(project)
  const seeding=bundle===undefined
  const checkSeed=()=>{
   if(seeding&&this.db.prepare('SELECT seeded FROM kt_projects WHERE id=?').get(project)?.seeded===1)
    throw new ProjectError(409,'The synthetic walkthrough is already in this project.')
  }
  checkSeed()
  const rows=seeding?await this.services.examples():[await readSubmission(bundle)]
  const ready:Prepared[]=[]
  for(const row of rows)ready.push(await this.prepare(row))
  return this.write(()=>{
   const user=auth()
   requireRole(user,'operator','owner')
   checkSeed()
   if(seeding){
    this.db.prepare('UPDATE kt_projects SET seeded=1 WHERE id=?').run(project)
    this.event(project,user,'seeded','Added three synthetic transfers')
   }
   // Reverse insertion keeps the original order in the newest-first list.
   return {ids:ready.reverse().map(row=>{
    if(this.duplicate(project,row.evidence,row.source))
     throw new ProjectError(409,'This project already contains the take, its frame sequence or its batch position.')
    return this.store(project,user,row).id
   }).reverse()}
  })
 }
 private async transfer(body:unknown,auth:()=>User):Promise<Responses['transfer']>{
  requireRole(auth(),'operator','owner')
  const {projectId,batchId,bundle}=transfer.parse(body)
  this.project(projectId)
  const take=await readSubmission(bundle)
  if(!take.batch||take.batch.id!==batchId)
   throw new ProjectError(422,'Select one saved recording from the requested batch.')
  ensureRealProvenance(take)
  const source=sourceDigest(take)
  const prior=():Responses['transfer']|undefined=>{
   const id=this.duplicate(projectId,take,source)
   if(!id)return
   const {item,take:saved}=this.open(id)
   const same=saved.id===take.id&&(item.captureSha256??digest(capture(saved)))===digest(capture(take))
   return {state:same?'present':'conflict',item}
  }
  // A verified retry needs no worker. Even a read after unpacking must use
  // current privileges, since the original session may have been revoked.
  requireRole(auth(),'operator','owner')
  const previous=prior()
  if(previous)return previous
  const prepared=await this.prepare(take,source)
  return this.write(()=>{
   const user=auth()
   requireRole(user,'operator','owner')
   this.project(projectId)
   // Serialize two racing retries with classic submissions and decisions.
   return prior()??{state:'created',item:this.store(projectId,user,prepared)}
  })
 }
 private open(id:string):Checked{
  const row=this.db.prepare(`SELECT i.id,i.project,i.data,i.version,p.evidence,p.report,p.report_hash FROM kt_items i
   JOIN kt_pixels p ON i.id=p.id WHERE i.id=?`).get(id)
  if(!row)throw new ProjectError(404,'This take is unavailable.')
  try{
   const original=validate(JSON.parse(String(row.evidence)))
   const item=this.item({id:row.id,project:row.project,data:row.data,version:row.version},original)
   const report=JSON.parse(String(row.report)) as AuditReport
   if(digest(original)!==item.sha256||original.id!==item.takeId||sha(String(row.report))!==row.report_hash||
      item.parentTakeId!==original.parent||
      (item.captureSha256!==undefined&&item.captureSha256!==digest(capture(original)))||
      (item.batchRef&&!isDeepStrictEqual(item.batchRef,batchRef(original.batch)))||
      report.id!==original.id||!isDeepStrictEqual(original.audit,auditSummary(report)))throw Error()
   const take=validate({...original,review:item.review,reviewedAt:item.reviewedAt??undefined,note:item.note})
   return {item,take,report}
  }catch{throw new ProjectError(409,'Stored evidence or its pixel report failed validation. Release is blocked.')}
 }
 private retryFrame(body:unknown){
  const {id,otherId}=retryPair.parse(body)
  // Scope the pair before opening either recording. No take-ID search across
  // projects, even when a different project contains the same capture.
  if(id===otherId||!this.db.prepare(`SELECT 1 FROM kt_items a JOIN kt_items b ON a.project=b.project
    WHERE a.id=? AND b.id=?`).get(id,otherId))throw new ProjectError(404,'Retry pair unavailable.')
  const broken=()=>new ProjectError(409,'These recordings do not form a valid retry pair.')
  const current=this.open(id),target=this.open(otherId)
  for(const {item,take,report} of [current,target]){
   if(!take.frames)throw new ProjectError(422,'The linked take has no stored JPEG frames.')
   if(item.origin!==take.origin||item.simulated!==(take.origin==='test')||
      !isDeepStrictEqual(item.task,take.command.task)||report.source!==take.origin||
      !isDeepStrictEqual(report.reference,take.result)||report.frames.length!==take.samples.length||
      report.frames.some((f,i)=>f.sample.t!==take.samples[i].t))throw broken()
  }
  const [child,parent]=current.take.parent===target.take.id?[current,target]:[target,current]
  if(child.take.parent!==parent.take.id||child.item.projectId!==parent.item.projectId)throw broken()
  // Broken ancestry does not change submission or release rules. A comparison
  // is withheld when the visible chain has no consistent root.
  const seen=new Set([child.take.id])
  let ancestor=parent.item
  while(true){
   if(seen.has(ancestor.takeId)||ancestor.simulated!==child.item.simulated||
      !isDeepStrictEqual(ancestor.task,child.item.task))throw broken()
   seen.add(ancestor.takeId)
   if(!ancestor.parentTakeId)break
   const row=this.db.prepare('SELECT id,project,data,version FROM kt_items WHERE project=? AND take_id=?')
    .get(child.item.projectId,ancestor.parentTakeId)
   if(!row)throw broken()
   ancestor=this.item({id:row.id,project:row.project,data:row.data,version:row.version})
  }
  const preview=retryPreview(target)
  if(!preview)throw new ProjectError(422,'No stored JPEG is available at the retry event.')
  try{jpegSize(preview.jpeg)}catch{throw new ProjectError(409,'The stored retry frame is invalid.')}
  return preview
 }
 private mutate(action:'claim'|'release'|'decide',body:unknown,user:User){
  requireRole(user,'owner','reviewer')
  const input=action==='decide'?decision.parse(body):mutation.parse(body)
  return this.write(()=>{
   const {item,take,report}=this.open(input.id)
   if(item.version!==input.version||item.review!=='pending')throw new ProjectError(409,conflict)
   if(item.claim&&item.claim.userId!==user.id)throw new ProjectError(409,'Another reviewer holds this take.')
   if(action!=='claim'&&!item.claim)throw new ProjectError(409,'Claim the take before deciding. Claims expire after ten minutes.')
   let event:string,detail:string
   if(action==='claim'){
    event='claimed';detail='Review reserved for ten minutes'
    item.claim={name:user.name,userId:user.id,expires:new Date(this.services.now()+leaseMs).toISOString()}
   }else if(action==='release'){
    item.claim=null;event='released';detail='Returned to queue'
   }else{
    const {verdict,note}=decision.parse(body)
    const done={...take,review:verdict,note,reviewedAt:this.time()}
    if(verdict==='accepted')checkApproval(done,report)
    validate(done)
    item.claim=null;item.review=verdict;item.reviewedAt=done.reviewedAt;item.reviewedBy=user.name;item.note=note
    event=verdict;detail=verdict==='accepted'?(item.simulated?'Simulation approved for rehearsal only':'Recording approved'):'Excluded from the dataset'
   }
   item.version++
   const count=this.db.prepare('UPDATE kt_items SET data=?,version=? WHERE id=? AND version=?')
    .run(storedItem(item,take),item.version,item.id,input.version)
   if(count.changes!==1)throw new ProjectError(409,conflict)
   this.event(item.projectId,user,event,detail,item.id)
   return {item}
  })
 }
 private publish(project:string,user:User){
  requireRole(user,'owner')
  return this.write(()=>{
   this.project(project)
   const ids=this.db.prepare("SELECT id FROM kt_items WHERE project=? AND json_extract(data,'$.review')='accepted' ORDER BY id").all(project)
   const rows=[]
   for(const row of ids){
    const checked=this.open(String(row.id))
    if(checked.take.origin!=='camera'&&checked.take.origin!=='video')continue
    rows.push(approvedRow(checked,project))
   }
   if(!rows.length)throw new ProjectError(422,'Approve at least one camera or uploaded recording first. Simulations are excluded.')
   const snapshot=sha(JSON.stringify(rows))
   if(this.db.prepare('SELECT id FROM kt_releases WHERE project=? AND snapshot=?').get(project,snapshot))
    throw new ProjectError(409,'These recordings are already frozen. Download the existing manifest.')
   const id=randomUUID(),created=this.time()
   const payload=JSON.stringify({version:'kinetic.release.v1',policy:policy.version,id,projectId:project,created,rows})
   const release:Release={id,created,createdBy:user.name,count:rows.length,sha256:sha(payload)}
   this.db.prepare('INSERT INTO kt_releases(id,project,snapshot,header,payload) VALUES(?,?,?,?,?)')
    .run(id,project,snapshot,JSON.stringify(release),payload)
   this.event(project,user,'frozen',rows.length+' approved recordings · '+release.sha256.slice(0,12))
   return {release}
  })
 }
 private manifest(id:string){
  const row=this.db.prepare('SELECT project,header,payload FROM kt_releases WHERE id=?').get(id)
  if(!row)throw new ProjectError(404,'Release not found.')
  const header=JSON.parse(String(row.header)) as Release
  const payload=JSON.parse(String(row.payload))
  if(sha(String(row.payload))!==header.sha256||header.id!==id||payload.id!==id||
     payload.projectId!==row.project||header.count!==payload.rows?.length||header.created!==payload.created)
   throw new ProjectError(409,'The release checksum does not match.')
  return {manifest:{...payload,sha256:header.sha256}}
 }
 // Only used by the authenticated release writer. Never trust a client-supplied
 // list of rows or construct paths from the user-provided name of a project.
 releasePair(project:string,row:TeamManifest['rows'][number]){
  const checked=this.open(row.id)
  if(!isDeepStrictEqual(approvedRow(checked,project),row))
   throw new ProjectError(409,'An approved recording or audit no longer matches its frozen release.')
  const bundle=JSON.stringify({version:policy.version,take:checked.take,sha256:row.evidenceSha256})
  if(Buffer.byteLength(bundle)>maxBytes)throw new ProjectError(413,'A reviewed recording exceeds 32 MiB.')
  return {bundle,report:JSON.stringify(checked.report)}
 }
 async handle(action:string,body:unknown,auth:()=>User):Promise<unknown>{
  const user=auth()
  switch(action){
   case 'projects':return {projects:this.projects()}
   case 'create':return this.create(user,z.strictObject({name:z.string().trim().min(2).max(80)}).parse(body).name)
   case 'list':return this.list(byProject.parse(body).projectId)
   case 'seed':return this.submit(byProject.parse(body).projectId,auth)
   case 'submit':{
    const {projectId,bundle}=submission.parse(body)
    return this.submit(projectId,auth,bundle)
   }
   case 'transfer':return this.transfer(body,auth)
   case 'open':return this.open(byId.parse(body).id)
   case 'retryFrame':return this.retryFrame(body)
   case 'bundle':return {bundle:await pack(this.open(byId.parse(body).id).take)}
   case 'claim':case 'release':case 'decide':return this.mutate(action,body,user)
   case 'publish':return this.publish(byProject.parse(body).projectId,user)
   case 'manifest':return this.manifest(byId.parse(body).id)
   default:throw new ProjectError(404,'Unknown workspace action.')
  }
 }
}
