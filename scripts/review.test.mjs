import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {existsSync,mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,resolve} from 'node:path'
import {spawn,spawnSync} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {unzipSync} from 'fflate'
import {manifestCheck,stationState,supported,verifyServed} from './launch.mjs'

test('launcher checks Node compatibility and rejects unrelated apps or editions',async()=>{
 assert.equal(supported('22.12.1'),false)
 assert.equal(supported('22.13.0'),true)
 assert.equal(supported('26.7.0'),true)
 let status={configured:true}
 const server=createServer((req,res)=>{
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify(status))
 })
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const port=server.address().port
 try{
  assert.equal(await stationState(port,'station'),'busy')
  status={...status,station:'kinetic-v1',edition:'station',usage:0,budget:8}
  assert.equal(await stationState(port,'station'),'running')
  await assert.rejects(verifyServed(port,'dist'),/different Kinetic build/)
  assert.equal(await stationState(port,'review'),'busy')
  status.edition='review'
  assert.equal(await stationState(port,'review'),'busy')
  status.configured=false
  assert.equal(await stationState(port,'review'),'running')
 }finally{server.close()}
})

function extracted(fn){
 return async()=>{
  const dir=mkdtempSync(resolve(tmpdir(),'kinetic portable '))
  try{
   const archive=unzipSync(readFileSync('.runtime/Kinetic-review.zip'))
   for(const [name,data] of Object.entries(archive)){
    const target=resolve(dir,name)
    assert.ok(name.startsWith('Kinetic-review/')&&!name.includes('..')&&!name.includes('\\'))
    assert.doesNotMatch(name,/\.env|node_modules|\.runtime|\.kinetic\.json|\.qa\.json|\.pem/)
    mkdirSync(dirname(target),{recursive:true})
    writeFileSync(target,data)
   }
   await fn(resolve(dir,'Kinetic-review'))
  }finally{rmSync(dir,{recursive:true,force:true})}
 }
}
const env={PATH:process.env.PATH,SARVAM_API_KEY:'ignored-test-value'}
test('portable sample review enforces both holds without accounts or Team storage',extracted(async cwd=>{
 assert.ok(manifestCheck(cwd)>25)
 const storage=resolve(cwd,'.runtime/team')
 assert(!existsSync(storage))
 const slot=createServer()
 slot.listen(0,'127.0.0.1')
 await once(slot,'listening')
 const port=slot.address().port,url='http://127.0.0.1:'+port
 await new Promise(done=>slot.close(done))
 // Exercise only the extracted executable. No station checkout, key, account
 // or fixed reviewer port is needed by this process.
 const child=spawn(process.execPath,['station.cjs'],{
  cwd,env:{PATH:process.env.PATH,PORT:String(port)},stdio:['ignore','pipe','ignore']
 })
 const closed=once(child,'close')
 try{
  const [banner]=await Promise.race([
   once(child.stdout,'data',{signal:AbortSignal.timeout(12000)}),
   closed.then(()=>{throw Error('The extracted reviewer stopped before startup.')})
  ])
  assert(String(banner).includes(url+'/'))
  const health=async()=>{
   const response=await fetch(url+'/api/status',{redirect:'error',signal:AbortSignal.timeout(5000)})
   assert.deepEqual(await response.json(),{station:'kinetic-v1',edition:'review',configured:false,usage:0,budget:0})
  }
  async function post(action,body={},token='',expected=200,origin=url){
   const response=await fetch(url+'/api/team/'+action,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),body:JSON.stringify(body),
    headers:{Origin:origin,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})}
   })
   assert.equal(response.status,expected,action+' returned HTTP '+response.status)
   assert.equal(response.headers.get('Cache-Control'),'no-store')
   assert.equal(response.headers.has('Set-Cookie'),false)
   if(action.startsWith('sample/')&&origin===url){
    assert.equal(response.headers.get('X-Kinetic-Sample-Evidence'),'packaged')
   }
   const text=await response.text()
   assert(!token||!text.includes(token),'Unexpected session token in response')
   const data=JSON.parse(text)
   if(expected!==200)assert.deepEqual(Object.keys(data),['error'])
   return data
  }
  await health()
  await post('sample/start',{},'',403,'http://localhost:'+port)
  await post('sample/status',{},'',401)
  const {token,...initial}=await post('sample/start')
  assert(typeof token==='string'&&token.startsWith('kd1_'))
  assert.equal(initial.user.role,'reviewer')
  assert(Date.parse(initial.expires)>Date.now())
  assert.equal(initial.items.length,3)
  assert.equal(initial.items.filter(i=>i.hold).length,2)
  const sample=(action,body={},expected=200)=>post('sample/'+action,body,token,expected)
  assert.deepEqual(await sample('status'),initial)
  for(const action of ['status','setup','login','members','projects','create','submit','publish','archive']){
   await post(action,{},'',404)
   await post(action,{},token,404)
  }
  await sample('submit',{},404)
  await sample('publish',{},404)
  const scenes=new Set()
  for(const entry of initial.items){
   const {id,version}=entry
   const {take,report,item}=await sample('open',{id})
   assert.deepEqual(item,entry)
   assert(item.simulated&&item.finalFramePass&&item.review==='pending')
   assert.equal(take.origin,'fixture')
   assert.equal(take.frames,undefined)
   assert.equal(take.id,item.takeId)
   assert.equal(report.id,take.id)
   assert.equal(report.source,'fixture')
   assert.deepEqual(report.reference,take.result)
   assert.deepEqual(report.frames.map(f=>f.sample.t),take.samples.map(f=>f.t))
   scenes.add(take.scene)
   assert.equal(item.hold,take.scene!=='clean')
   assert.equal(report.replay.status,take.scene==='detour'?'block':'ready')
   if(take.scene==='return')assert.equal(report.continuity?.decoded?.severity,'discrepancy')
   const claimed=await sample('claim',{id,version})
   const current=claimed.items.find(i=>i.id===id)
   assert.equal(current.claim.userId,initial.user.id)
   const decision={id,version:current.version,verdict:'accepted'}
   await sample('decide',{...decision,version},409)
   await sample('decide',{...decision,hold:false},400)
   await sample('decide',{...decision,note:'Untrusted override'},400)
   if(item.hold)await sample('decide',decision,422)
   assert.deepEqual(await sample('status'),claimed)
   const verdict=item.hold?'excluded':'accepted'
   const reviewed=await sample('decide',{...decision,verdict})
   assert.equal(reviewed.items.find(i=>i.id===id).review,verdict)
   const reopened=await sample('open',{id})
   assert.equal(reopened.take.review,verdict)
   assert.deepEqual(reopened.report,report)
  }
  assert.deepEqual(scenes,new Set(['clean','detour','return']))
  const finished=await sample('status')
  assert.equal(finished.project.pending,0)
  assert.equal(finished.items.filter(i=>i.review==='accepted').length,1)
  assert.deepEqual(await sample('logout'),{ok:true})
  await sample('status',{},401)
  await sample('open',{id:initial.items[0].id},401)
  await health()
 }finally{
  if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM')
  await closed
 }
 assert(!existsSync(storage),'Offline sample review must leave no Team database')
}))
test('extracted reviewer detects damaged files and starts without npm',extracted(async cwd=>{
 assert.ok(manifestCheck(cwd)>25)
 const result=spawnSync(process.execPath,['launch.mjs','--check'],{cwd,env,encoding:'utf8',timeout:6000})
 assert.equal(result.status,0,result.stderr)
 assert.match(result.stdout,/Verified/)
 writeFileSync(resolve(cwd,'dist/index.html'),'altered')
 assert.throws(()=>manifestCheck(cwd),/Changed or missing/)
}))
test('isolated offline server serves all assets, checks sample video ranges and reuses its port',extracted(async cwd=>{
 const url='http://127.0.0.1:4174'
 assert.equal(await stationState(4174,'review'),'available','Close the portable reviewer on port 4174 before testing.')
 const child=spawn(process.execPath,['launch.mjs'],{cwd,env,stdio:['ignore','pipe','pipe']})
 let stderr=''
 child.stderr.on('data',s=>{stderr+=s.toString().slice(0,500)})
 try{
  for(let i=0;i<80&&child.exitCode===null;i++){
   if(await stationState(4174,'review')==='running')break
   await delay(60)
  }
  assert.equal(await stationState(4174,'review'),'running',stderr)
  const status=await (await fetch(url+'/api/status')).json()
  assert.deepEqual(status,{station:'kinetic-v1',edition:'review',configured:false,usage:0,budget:0})
  const reuse=spawnSync(process.execPath,['launch.mjs'],{cwd,env,encoding:'utf8',timeout:5000})
  assert.equal(reuse.status,0,reuse.stderr)
  assert.match(reuse.stdout,/already running/)
  assert.ok(await verifyServed(4174,resolve(cwd,'dist'),true)>=20)
  const files=Object.keys(JSON.parse(readFileSync(resolve(cwd,'files.json'))))
  for(const file of files.filter(f=>f.startsWith('dist/'))){
   const target=url+file.slice(4)
   const data=readFileSync(resolve(cwd,file))
   const res=await fetch(target)
   assert.equal(res.status,200,file)
   assert.ok(data.equals(Buffer.from(await res.arrayBuffer())),file)
   if(file.endsWith('.mp4')){
    const range=await fetch(target,{headers:{Range:'bytes=5-37'}})
    assert.equal(range.status,206)
    assert.ok(data.subarray(5,38).equals(Buffer.from(await range.arrayBuffer())))
   }
  }
  const post=(path,body)=>fetch(url+path,{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)})
  const disabled=await post('/api/task',{text:'red to blue'})
  assert.equal((await post('/api/team/status',{})).status,404)
  assert.equal(disabled.status,502)
  assert.match((await disabled.json()).error,/offline review/)
  const example=file=>readFileSync('scripts/robotics/example/'+file,'utf8')
  const align={evidence:example('synthetic-export.json'),csv:example('index.csv'),fps:40,episode:7,
   anchors:JSON.parse(example('anchors.json')).anchors,simulation:true,consent:true}
  const valid=await (await post('/api/align',align)).json()
  assert.equal(valid.alignment?.quality.matched,61,valid.error)
  assert.ok(valid.alignment.quality.max_abs_delta_ms<=7.21)
  align.csv=align.csv.split('\n').filter(s=>!s.startsWith('244,')).join('\n')
  assert.equal((await post('/api/align',align)).status,422)
 }finally{
  if(child.exitCode===null){const exit=once(child,'exit');child.kill('SIGTERM');await exit}
 }
}))
