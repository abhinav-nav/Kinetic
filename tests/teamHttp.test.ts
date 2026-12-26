import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {createServer} from 'node:net'
import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {makeSequence} from '../scripts/registration-scenes.ts'
import {makeTake,pack,unpack} from '../src/archive.ts'

// Full HTTP flow against a disposable origin, isolated DB and generated clips.
// The station process gets no Sarvam key and starts outside the checkout.
test('two separate logins transfer an evidence file through independent pixel review to an immutable release',async t=>{
 const root=mkdtempSync(resolve(tmpdir(),'kinetic-http-'))
 const slot=createServer()
 slot.listen(0,'127.0.0.1')
 await once(slot,'listening')
 const address=slot.address()
 if(!address||typeof address==='string')throw Error('No loopback address')
 const port=address.port,base='http://127.0.0.1:'+port
 await new Promise<void>(ok=>slot.close(()=>ok()))
 const child=spawn(process.execPath,['--import',import.meta.resolve('tsx'),resolve('server/start.ts')],{
  cwd:root,env:{PORT:String(port),PATH:process.env.PATH},stdio:['ignore','pipe','pipe']
 })
 let startup=''
 child.stderr.on('data',chunk=>{startup+=chunk.toString().slice(0,180)})
 t.after(async()=>{
  if(child.exitCode===null){const done=once(child,'exit');child.kill();await done}
  rmSync(root,{recursive:true,force:true})
 })
 let online=false
 for(let i=0;i<120&&child.exitCode===null;i++){
  const status=await fetch(base+'/api/status').catch(()=>null)
  if(status?.ok){online=!(await status.json()).configured;break}
  await sleep(50)
 }
 assert.ok(online,startup)
 async function post(action:string,body:unknown={},token='',expected=200,origin=base){
  const r=await fetch(base+'/api/team/'+action,{method:'POST',
   headers:{Origin:origin,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
   body:JSON.stringify(body),signal:AbortSignal.timeout(35000)})
  const data=await r.json()
  assert.equal(r.status,expected,action+' · '+(data.error??'unexpected response'))
  assert.equal(r.headers.get('Cache-Control'),'no-store')
  return data
 }
 assert.equal((await post('status')).initialized,false)
 await post('projects',{},'',401)
 await post('setup',{name:'offline',password:randomUUID()},'',403,'http://localhost:'+port)
 const owner=await post('setup',{name:'Station one',password:randomUUID()})
 const {project}=await post('create',{name:'Pallet A'},owner.token)
 const {code}=await post('invite',{role:'reviewer'},owner.token)
 const reviewer=await post('join',{name:'Reviewer two',password:randomUUID(),code})
 const {input}=await makeSequence('Fixed mat',undefined,'Settled')
 const take=makeTake({...input,origin:'video',clock:{startUTC:new Date().toISOString(),width:640,height:360,sourceTime:0}})
 const evidence={projectId:project.id,bundle:await pack(take)}
 await post('submit',evidence,reviewer.token,403)
 const {ids:[id]}=await post('submit',evidence,owner.token)
 const initial=await post('open',{id},reviewer.token)
 assert.equal(initial.item.hold,false)
 assert.equal(initial.report.frames.length,take.samples.length)
 await post('claim',{id,version:1},reviewer.token)
 await post('claim',{id,version:1},owner.token,409)
 await post('decide',{id,version:2,verdict:'accepted',note:'reviewed test'},reviewer.token)
 const {release}=await post('publish',{projectId:project.id},owner.token)
 const {manifest}=await post('manifest',{id:release.id},owner.token)
 const {bundle}=await post('bundle',{id},owner.token)
 assert.equal((await unpack(bundle)).review,'accepted')
 assert.equal(JSON.parse(bundle).sha256,manifest.rows[0].evidenceSha256)
 assert.equal(release.count,1)
 await post('revoke',{id:reviewer.user.id},owner.token)
 await post('open',{id},reviewer.token,401)
 await post('logout',{},owner.token)
 await post('projects',{},owner.token,401)
 assert.equal((await fetch(base+'/.runtime/team/workspace.sqlite')).status,404)
 if(process.platform!=='win32')assert.equal(statSync(resolve(root,'.runtime/team/workspace.sqlite')).mode&0o777,0o600)
})
