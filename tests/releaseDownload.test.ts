import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {zipSync,strToU8} from 'fflate'
import {receiveArchive,type Transfer} from '../src/releaseDownload.ts'
import {setTeamToken,team,teamArchive,TeamError,type Release} from '../src/workspaceApi.ts'

const release:Release={id:'fabd76f9-65dc-4815-90bf-d70008bd2ec8',sha256:'a'.repeat(64),
 count:1,created:'2026-01-01T00:00:00.000Z',createdBy:'Test'}
const item='da5e31f5-8d0e-4876-b4d1-04cdfc9511dc'
const zip=zipSync({
 'release.json':strToU8(JSON.stringify(release)),
 ['evidence/'+item+'.kinetic.json']:strToU8(JSON.stringify({fixture:'x'.repeat(300000)})),
 ['audits/'+item+'.audit.json']:strToU8('{"test":true}')
},{level:0})
const hash=createHash('sha256').update(zip).digest('hex')
const headers={
 'Content-Type':'application/zip',
 'Content-Length':String(zip.length),
 'X-Kinetic-Release-Sha256':release.sha256,
 'X-Kinetic-Archive-Sha256':hash
}
const signal=()=>new AbortController().signal
function fake(bytes:Uint8Array=zip,fields:Record<string,string>={},status=200){
 const stream=new ReadableStream<Uint8Array>({start(controller){
  for(let i=0;i<bytes.length;i+=6262)controller.enqueue(bytes.subarray(i,i+6262))
  controller.close()
 }})
 return new Response(stream,{headers:{...headers,...fields},status})
}
const receive=(response:Response)=>receiveArchive(response,release.sha256,signal())

test('a complete multi-chunk transfer exposes exact ZIP bytes only after comparing the digest',async()=>{
 const steps:Transfer[]=[]
 const {blob,sha256}=await receiveArchive(fake(),release.sha256,signal(),p=>steps.push(p))
 assert.equal(blob.type,'application/zip')
 assert.deepEqual(new Uint8Array(await blob.arrayBuffer()),zip)
 assert.equal(sha256,hash)
 assert.deepEqual(steps[0],{phase:'receiving',bytes:0,total:zip.length})
 assert.ok(steps.some(p=>p.phase==='receiving'&&p.bytes>=262144))
 assert.deepEqual(steps.at(-1),{phase:'checking',bytes:zip.length,total:zip.length})
})

test('reject a different release, invalid hash or wrong media type, even with identical bytes',async()=>{
 await assert.rejects(receive(fake(zip,{'X-Kinetic-Release-Sha256':'b'.repeat(64)})),/different release/)
 await assert.rejects(receive(fake(zip,{'X-Kinetic-Archive-Sha256':'bad'})),/invalid ZIP/)
 await assert.rejects(receive(fake(zip,{'Content-Type':'application/json'})),/complete ZIP response/)
 await assert.rejects(receive(fake(zip,{},206)),/complete ZIP response/)
 await assert.rejects(receive(new Response(null,{headers})),/empty ZIP/)
})

test('bound allocation by the declared size and cancel rejected streams before reading',async()=>{
 for(const value of ['', '0', '-1','32e3','999999999999999999999',String(128*1024*1024+1)]){
  let cancelled=false
  const response=new Response(new ReadableStream({cancel(){cancelled=true}}),
   {headers:{...headers,'Content-Length':value}})
  await assert.rejects(receive(response),/invalid ZIP|exceeds 128 MiB/)
  assert.ok(cancelled)
 }
})

test('truncate or overrun the transfer and no file is returned',async()=>{
 await assert.rejects(receive(fake(zip.subarray(0,-1))),/Incomplete ZIP/)
 await assert.rejects(receive(fake(zip,{'Content-Length':String(zip.length-1)})),/exceeded its declared size/)
 const interrupted=new Response(new ReadableStream({start(c){c.error(Error('connection closed'))}}),{headers})
 await assert.rejects(receive(interrupted),/transfer interrupted/)
})

test('same-size byte corruption fails even if the release header is unchanged',async()=>{
 const other=zip.slice()
 other[170]^=1
 await assert.rejects(receive(fake(other)),/ZIP checksum failed/)
})

test('cancelling a stalled read releases the response body and prevents a download',async()=>{
 const controller=new AbortController()
 let cancelled=false
 const response=new Response(new ReadableStream({cancel(){cancelled=true}}),{headers})
 const download=receiveArchive(response,release.sha256,controller.signal)
 controller.abort()
 await assert.rejects(download,{name:'AbortError'})
 assert.ok(cancelled)
 assert.equal(response.body?.locked,false)
})

test('archive requests post only the selected ID, digest and confirmation through the authenticated API',async t=>{
 // Stub the transport before calling the client. No HTTP or storage is used.
 t.mock.method(globalThis,'fetch',async(path:string,options:RequestInit)=>{
  assert.equal(path,'/api/team/archive')
  assert.equal(options.method,'POST')
  assert.equal(options.redirect,'error')
  assert.equal(new Headers(options.headers).get('Authorization'),'Bearer simulated-session')
  assert.deepEqual(JSON.parse(String(options.body)),{id:release.id,sha256:release.sha256,confirm:true})
  return fake()
 })
 setTeamToken('simulated-session')
 try{
  const file=await teamArchive(release,signal())
  assert.equal(file.sha256,hash)
 }finally{setTeamToken('')}
})

test('JSON errors retain their status and a revoked session clears the next authorization header',async t=>{
 const calls:(string|null)[]=[]
 t.mock.method(globalThis,'fetch',async(path:string,options:RequestInit)=>{
  calls.push(new Headers(options.headers).get('Authorization'))
  if(path==='/api/team/status')return Response.json({user:null,available:true,initialized:true})
  if(calls.length===1)return Response.json({error:'Download files separately.'},{status:413})
  return Response.json({error:'Session expired.'},{status:401})
 })
 setTeamToken('simulated-session')
 try{
  await assert.rejects(teamArchive(release,signal()),e=>e instanceof TeamError&&e.status===413&&e.message==='Download files separately.')
  await assert.rejects(teamArchive(release,signal()),e=>e instanceof TeamError&&e.status===401)
  await team('status')
  assert.deepEqual(calls,['Bearer simulated-session','Bearer simulated-session',null])
 }finally{setTeamToken('')}
})
