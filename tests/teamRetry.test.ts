import {before,test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {z} from 'zod'
import {Projects,ProjectError} from '../server/projects.ts'
import {Identity} from '../server/identity.ts'
import {exampleTakes,recheck} from '../server/recheck.ts'
import {inspectWorkspace} from '../scripts/team-backup.ts'
import {makeSequence,type Extension} from '../scripts/registration-scenes.ts'
import {makeTake,pack,type Take} from '../src/archive.ts'
import type {Responses,User} from '../src/workspaceApi.ts'
import {auditPixels} from '../src/forensics.ts'
import type {Task} from '../src/domain.ts'

const owner:User={id:randomUUID(),role:'owner',name:'Test owner'}
const reviewer:User={id:randomUUID(),role:'reviewer',name:'Test reviewer'}
const clock={startUTC:'2026-12-25T12:00:00.000Z',sourceTime:0,width:640,height:360}
const status=(code:number)=>(e:unknown)=>e instanceof ProjectError && e.status===code
const task:Task={object:'red',bin:'blue'}
async function scene(extension:Extension,requested=task){
  const {input,read}=await makeSequence('Fixed mat',requested,extension)
  const take=makeTake({...input,clock})
  return {take,report:await auditPixels(take,read)}
}
type Scene=Awaited<ReturnType<typeof scene>>
let incident:Scene,clean:Scene,third:Scene,different:Scene
before(async()=>{
  incident=await scene('Exit and return')
  clean=await scene('Settled')
  third=await scene('Brief loss')
  different=await scene('Settled',{object:'green',bin:'gold'})
})
function api(p:Projects){
  return <K extends keyof Responses>(action:K,body:unknown,user=reviewer)=>
    p.handle(action,body,()=>user) as Promise<Responses[K]>
}
async function setup(t:TestContext){
  // Everything stays in RAM. This inert owner row exists solely to exercise
  // the backup validator's owner invariant, with no password or live session.
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  new Identity(db)
  db.prepare("INSERT INTO identity_users VALUES(?,?,'test','owner',1,zeroblob(16),zeroblob(32),0,NULL)")
    .run(owner.id,owner.name)
  const measured=new Map<string,Scene>()
  const service=new Projects(db,{audit:async take=>{
    if(take.origin==='fixture')return recheck(take)
    const {report}=measured.get(take.id)!
    return {...report,id:take.id,source:take.origin}
  }})
  const call=api(service)
  const project=async()=> (await call('create',{name:randomUUID()},owner)).project.id
  const projectId=await project()
  // Synthetic JPEGs tagged as recordings exercise scope boundaries exclusively
  // within these disposable in-memory projects.
  const submit=async(s:Scene,patch:Partial<Take>={},dest=projectId)=>{
    const take={...s.take,id:randomUUID(),...patch}
    measured.set(take.id,s)
    const {ids:[id]}=await call('submit',{projectId:dest,bundle:await pack(take)},owner)
    return {id,take}
  }
  const preview=(id:string,otherId:string)=>call('retryFrame',{id,otherId})
  const list=()=>call('list',{projectId})
  const changes=()=>db.prepare('SELECT total_changes() AS n').get()!.n
  return {db,call,projectId,project,submit,preview,list,changes}
}

test('a retry shows one observed frame in either direction and never changes a decision',async t=>{
  const {db,submit,list,preview,changes,call}=await setup(t)
  const parent=await submit(incident)
  const child=await submit(clean,{parent:parent.take.id})
  const before=await list()
  assert.equal(before.items[0].parentTakeId,parent.take.id)
  assert.ok(!('parentTakeId' in before.items[1]))
  assert.doesNotMatch(JSON.stringify(before),/data:image|_batch/)
  const writes=changes()
  const earlier=await preview(child.id,parent.id)
  const later=await preview(parent.id,child.id)
  assert.deepEqual(Object.keys(earlier).sort(),['at','jpeg','takeId'])
  const issue=incident.report.continuity?.decoded
  assert.ok(issue && earlier.at>=issue.at && earlier.at<=issue.through)
  assert.ok(earlier.at>incident.take.result.at)
  assert.equal(later.at,clean.report.replay.at)
  for(const [result,{take}] of [[earlier,parent],[later,child]] as const){
    assert.equal(result.takeId,take.id)
    const index=take.samples.findIndex(f=>f.t===result.at)
    assert.equal(result.jpeg,take.frames![index])
    assert.match(result.jpeg,/^data:image\/jpeg;base64,/)
  }
  assert.deepEqual(await list(),before)
  assert.equal(changes(),writes)
  const {item}=await call('claim',{id:child.id,version:1})
  const done=await call('decide',{id:child.id,version:item.version,verdict:'accepted'})
  assert.equal(done.item.parentTakeId,parent.take.id)
  assert.equal((await call('open',{id:child.id})).item.parentTakeId,parent.take.id)
  assert.deepEqual(await preview(child.id,parent.id),earlier)
  assert.equal((await inspectWorkspace(db)).items,2)
})

test('legacy queue and open recover immutable ancestry without startup or read writes',async t=>{
  const {submit,db,projectId,changes}=await setup(t)
  const parent=await submit(incident)
  const child=await submit(clean,{parent:parent.take.id})
  db.exec("UPDATE kt_items SET data=json_remove(data,'$.parentTakeId')")
  const writes=changes()
  const fresh=api(new Projects(db))
  for(let i=0;i<2;i++){
    const {items}=await fresh('list',{projectId})
    assert.equal(items[0].parentTakeId,parent.take.id)
    assert.ok(!('parentTakeId' in items[1]))
  }
  const {item}=await fresh('open',{id:child.id})
  assert.equal(item.parentTakeId,parent.take.id)
  assert.equal((await fresh('retryFrame',{id:parent.id,otherId:child.id})).takeId,child.take.id)
  assert.equal((await inspectWorkspace(db)).items,2)
  assert.equal(changes(),writes)
})

test('an edited parent projection cannot override either stored evidence or backup verification',async t=>{
  const {submit,db,call,preview}=await setup(t)
  const parent=await submit(incident)
  const child=await submit(clean,{parent:parent.take.id})
  const replace=db.prepare("UPDATE kt_items SET data=json_set(data,'$.parentTakeId',?) WHERE id=?")
  for(const put of [randomUUID(),null]){
    replace.run(put,child.id)
    await assert.rejects(call('open',{id:child.id}),status(409))
    await assert.rejects(preview(parent.id,child.id),status(409))
    await assert.rejects(inspectWorkspace(db),/validation failed/)
  }
  replace.run(parent.take.id,child.id)
  replace.run(child.take.id,parent.id)
  await assert.rejects(call('open',{id:parent.id}),status(409))
  await assert.rejects(inspectWorkspace(db),/validation failed/)
})

test('cross-project, non-adjacent, unrelated and malformed frame requests are refused',async t=>{
  const {submit,preview,call,project}=await setup(t)
  const a=await submit(incident)
  const b=await submit(clean,{parent:a.take.id})
  const c=await submit(third,{parent:b.take.id})
  assert.equal((await preview(b.id,c.id)).takeId,c.take.id)
  await assert.rejects(preview(a.id,c.id),status(409))
  await assert.rejects(preview(a.id,a.id),status(404))
  await assert.rejects(preview(a.id,randomUUID()),status(404))
  const scoped=await submit(clean,{parent:a.take.id},await project())
  await assert.rejects(preview(a.id,scoped.id),status(404))
  await assert.rejects(call('retryFrame',{id:a.id,otherId:b.id,at:99}),z.ZodError)
  await assert.rejects(call('retryFrame',{id:a.id}),z.ZodError)
  const unrelated=await submit(different)
  await assert.rejects(preview(a.id,unrelated.id),status(409))
})

test('a damaged pixel report prevents previewing either side of a stored pair',async t=>{
  const {db,submit,preview}=await setup(t)
  const parent=await submit(incident)
  const child=await submit(clean,{parent:parent.take.id})
  // Simulate damage in the disposable database after normal intake.
  db.exec('DROP TRIGGER kt_pixels_UPDATE')
  db.prepare("UPDATE kt_pixels SET report=json_set(report,'$.replay.at',0) WHERE id=?").run(parent.id)
  await assert.rejects(preview(child.id,parent.id),status(409))
  await assert.rejects(preview(parent.id,child.id),status(409))
})

test('broken chains, task mismatches and mixed recording scopes never supply a comparison',async t=>{
  const {submit,preview,project,db}=await setup(t)
  for(const kind of ['cycle','orphan','task','scope','no link']){
    const dest=await project(),childId=randomUUID()
    const parent=await submit(incident,{parent:kind==='cycle'?childId:kind==='orphan'?randomUUID():undefined},dest)
    const child=await submit(kind==='task'?different:clean,
      {id:childId,parent:kind==='no link'?undefined:parent.take.id,origin:kind==='scope'?'video':'test'},dest)
    await assert.rejects(preview(parent.id,child.id),status(409))
    await assert.rejects(preview(child.id,parent.id),status(409))
  }
  // A broken relationship alone does not invalidate authentic stored records.
  assert.equal((await inspectWorkspace(db)).items,10)
})

test('an orphan does not alter project release eligibility',async t=>{
  const {submit,call,projectId}=await setup(t)
  const a=await submit(clean,{parent:randomUUID(),origin:'video'})
  await call('claim',{id:a.id,version:1})
  await call('decide',{id:a.id,version:2,verdict:'accepted'})
  assert.equal((await call('publish',{projectId},owner)).release.count,1)
})

test('generated scenes without saved JPEGs cannot be returned as retry frames',async t=>{
  const {call,projectId,preview}=await setup(t)
  const [a,b]=await exampleTakes()
  const {ids:[id]}=await call('submit',{projectId,bundle:await pack(a)},owner)
  const {ids:[otherId]}=await call('submit',{projectId,bundle:await pack({...b,parent:a.id})},owner)
  await assert.rejects(preview(id,otherId),status(422))
  await assert.rejects(preview(otherId,id),status(422))
})
