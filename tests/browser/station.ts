import type {TestContext} from 'node:test'
import {strict as assert} from 'node:assert'
import {chromium} from 'playwright-core'
import {mkdtempSync,symlinkSync,rmSync,readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {unzipSync} from 'fflate'
import {tmpdir} from 'node:os'
import {resolve,dirname} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import type {Responses} from '../../src/workspaceApi.ts'

// Never attach to the operator's station, browser profile or user data.
// Use only dist or the packaged reviewer assets. No environment file,
// API key or persistent team directory is passed into this child process.
export async function temporaryStation(t:TestContext,portable=false){
 const root=mkdtempSync(resolve(tmpdir(),'kinetic-browser-'))
 const slot=createServer().listen(0,'127.0.0.1')
 await once(slot,'listening')
 const address=slot.address()
 assert(address&&typeof address!=='string')
 const {port}=address,base='http://127.0.0.1:'+port
 await new Promise<void>(ok=>slot.close(()=>ok()))
 if(portable){
  const contents=unzipSync(readFileSync('.runtime/Kinetic-review.zip'))
  for(const [name,data] of Object.entries(contents)){
   const relative=name.slice('Kinetic-review/'.length)
   if(!['station.cjs','scripts/robotics/align.py','scripts/robotics/read.mjs'].includes(relative)&&!relative.startsWith('dist/'))continue
   assert(name.startsWith('Kinetic-review/')&&!name.includes('..')&&!name.includes('\\'))
   const file=resolve(root,relative)
   mkdirSync(dirname(file),{recursive:true})
   writeFileSync(file,data)
  }
 }else symlinkSync(resolve('dist'),resolve(root,'dist'),'junction')
 const command=portable?['station.cjs']:['--import',import.meta.resolve('tsx'),resolve('server/start.ts')]
 const child=spawn(process.execPath,command,{
  cwd:root,env:{PATH:process.env.PATH,PORT:String(port),TMPDIR:root},stdio:['ignore','pipe','pipe']
 })
 let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined
 const errors:string[]=[]
 t.after(async()=>{
  try{await browser?.close()}finally{
   if(child.exitCode===null&&child.signalCode===null){const exit=once(child,'exit');child.kill();await exit}
   rmSync(root,{recursive:true,force:true})
  }
  assert.deepEqual(errors,[])
 })
 const ready=await Promise.race([
  once(child.stdout,'data',{signal:AbortSignal.timeout(15000)}).then(([data])=>String(data)),
  once(child,'exit').then(()=>'')
 ])
 assert(ready.includes(base+'/')&&ready.includes('offline'),'Isolated offline station did not start')
 async function post<T extends keyof Responses>(action:T,body:unknown,token=''):Promise<Responses[T]>{
  const r=await fetch(base+'/api/team/'+action,{method:'POST',headers:{
   Origin:base,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})
  },body:JSON.stringify(body),signal:AbortSignal.timeout(30000)})
  assert.equal(r.status,200,action)
  return r.json()
 }
 if(portable)assert.equal((await (await fetch(base+'/api/status')).json()).edition,'review')
 else assert.equal((await post('status',{})).initialized,false)
 browser=await chromium.launch({
  ...(process.env.KINETIC_CHROME?{executablePath:process.env.KINETIC_CHROME}:{channel:'chrome'}),
  headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update']
 })
 const page=await browser.newPage({viewport:{width:1380,height:930},permissions:[],acceptDownloads:true})
 page.setDefaultTimeout(15000)
 page.on('pageerror',e=>errors.push(e.name+' '+e.message.slice(0,120)))
 await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
 // The script runs in a fresh browser realm without the test transpiler's helpers.
 await page.addInitScript({content:`if(navigator.mediaDevices){
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{
   value:()=>{throw Error('Hardware capture disabled in browser tests')}
  })
 }`})
 const click=(name:string|RegExp)=>page.getByRole('button',{name,exact:typeof name==='string'}).click()
 return {root,base,page,post,click}
}
