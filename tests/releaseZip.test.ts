import {test,type TestContext} from 'node:test'
import {strict as assert} from 'node:assert'
import {createHash,randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {unzipSync} from 'fflate'
import {makeSequence} from '../scripts/registration-scenes.ts'
import {auditPixels} from '../src/forensics.ts'
import {makeTake,pack} from '../src/archive.ts'
import type {Task} from '../src/domain.ts'
import type {Responses,Release} from '../src/workspaceApi.ts'
import {Projects,ProjectError} from '../server/projects.ts'
import {prepareArchive} from '../server/releaseZip.ts'

const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
const owner={id:randomUUID(),role:'owner' as const,name:'Private lab'}
const req=(r:Release)=>({id:r.id,sha256:r.sha256,confirm:true})
const auth=()=>owner
const status=(n:number)=>(e:unknown)=>e instanceof ProjectError&&e.status===n
async function collect(zip:Awaited<ReturnType<typeof prepareArchive>>){
 const parts:Uint8Array[]=[]
 for await(const bytes of zip.chunks)parts.push(bytes)
 const buffer=Buffer.concat(parts)
 assert.equal(zip.size,buffer.byteLength)
 assert.equal(zip.archiveSha256,digest(buffer))
 return buffer
}

// Exercise camera-shaped data in an isolated in-memory database. The synthetic
// images never enter a station, a user dataset or a distributable archive.
async function setup(t:TestContext){
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 let reader:Awaited<ReturnType<typeof makeSequence>>['read']
 const projects=new Projects(db,{audit:async take=>auditPixels(take,reader)})
 const call=<A extends keyof Responses>(action:A,body:unknown)=>projects.handle(action,body,auth) as Promise<Responses[A]>
 const projectId=(await call('create',{name:'Confidential collection'})).project.id
 async function add(task:Task,origin:'test'|'video'='video'){
  const {input,read}=await makeSequence('Fixed mat',task)
  reader=read
  const take=makeTake({...input,origin,clock:{startUTC:new Date().toISOString(),sourceTime:0,width:640,height:360}})
  const {ids:[id]}=await call('submit',{projectId,bundle:await pack(take)})
  await call('claim',{id,version:1})
  await call('decide',{id,version:2,verdict:'accepted',note:'पुष्टि · 手動確認'})
  return id
 }
 const id=await add({object:'red',bin:'blue'})
 const freeze=async()=>(await call('publish',{projectId})).release
 const release=await freeze()
 const generate=(r=release)=>prepareArchive(projects,req(r),auth,new AbortController().signal)
 return {projects,db,release,generate,id,freeze,add,call}
}

test('an older ZIP is byte-stable after new approvals and excludes accepted test clips',async t=>{
 const {generate,id,freeze,add,call}=await setup(t)
 const first=await collect(await generate())
 const names=(key:string)=>['evidence/'+key+'.kinetic.json','audits/'+key+'.audit.json']
 const files=unzipSync(first)
 assert.deepEqual(Object.keys(files),['release.json',...names(id)])
 assert.equal(Buffer.from(files[names(id)[0]]).toString(),(await call('bundle',{id})).bundle)
 assert.doesNotMatch(first.toString(),/Confidential collection|Private lab/)
 await add({object:'green',bin:'blue'},'test')
 const secondId=await add({object:'green',bin:'gold'})
 const second=await freeze()
 assert.deepEqual(await collect(await generate()),first)
 const next=unzipSync(await collect(await generate(second)))
 assert.deepEqual(Object.keys(next),['release.json',...[id,secondId].sort().flatMap(names)])
 assert.equal(second.count,2)
})
test('archive preflight enforces exact size, cancellation and continued permission to receive evidence',async t=>{
 const {projects,release,generate}=await setup(t)
 const create=(limit:number)=>prepareArchive(projects,req(release),auth,new AbortController().signal,limit)
 const {size}=await generate()
 assert.equal((await collect(await create(size))).length,size)
 await assert.rejects(create(size-1),status(413))
 const controller=new AbortController()
 controller.abort()
 await assert.rejects(prepareArchive(projects,req(release),auth,controller.signal),{name:'AbortError'})
 let allowed=true
 const transfer=await prepareArchive(projects,req(release),()=>{
  if(!allowed)throw Error('Revoked')
  return owner
 },new AbortController().signal)
 await transfer.chunks.next()
 allowed=false
 await assert.rejects(collect(transfer),/Revoked/)
})
test('a changed decision or damaged audit blocks download before any new archive can be handed out',async t=>{
 const {db,generate,id}=await setup(t)
 const transfer=await generate()
 const saved=db.prepare('SELECT data FROM kt_items WHERE id=?').get(id)!.data as string
 db.prepare('UPDATE kt_items SET data=json_set(data,\'$.note\',\'modified note\') WHERE id=?').run(id)
 await assert.rejects(generate(),status(409))
 await assert.rejects(collect(transfer),status(409))
 db.prepare('UPDATE kt_items SET data=? WHERE id=?').run(saved,id)
 db.exec("DROP TRIGGER kt_pixels_UPDATE; UPDATE kt_pixels SET report='{}'")
 await assert.rejects(generate(),status(409))
})

test('offline ZIP verifier requires two pins and rejects unexpected, repeated, compressed or partial data',async t=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const {verifyTeamZip}=await import('../scripts/verify-team.ts')
 const {zipSync,Zip,ZipPassThrough}=await import('fflate')
 const dir=await mkdtemp(join(tmpdir(),'kinetic-artifact-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const path=join(dir,'release.zip')
 const {generate,release}=await setup(t)
 const bytes=await collect(await generate())
 const files=unzipSync(bytes)
 const check=async (data:Uint8Array)=>{
  await writeFile(path,data)
  return verifyTeamZip(path,release.sha256,digest(data))
 }
 await assert.rejects(check(bytes.subarray(0,bytes.length-2)))
 await assert.rejects(check(zipSync(files,{level:1})))
 await assert.rejects(check(zipSync({...files,'extra.txt':new Uint8Array([1])},{level:0})))
 const parts:Uint8Array[]=[]
 const zip=new Zip((err,data)=>{if(err)throw err;parts.push(data)})
 for(let i=0;i<2;i++){
  const file=new ZipPassThrough('release.json')
  zip.add(file)
  file.push(files['release.json'],true)
 }
 zip.end()
 await assert.rejects(check(Buffer.concat(parts)))
 const missing=await check(zipSync({'release.json':files['release.json']},{level:0}))
 assert(!missing.ok&&!missing.auditVerified)
 assert.equal(missing.missing,1)
})
