import {test,before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {spawn,type ChildProcess} from 'node:child_process'
import {chromium} from 'playwright-core'
import {unzipSync,strFromU8} from 'fflate'
import {writeFixture,sparseId} from '../robotics/relayout.ts'

let base='',dir='',child:ChildProcess
before(async()=>{
 dir=mkdtempSync(join(tmpdir(),'kinetic-public-'))
 const files=unzipSync(readFileSync('.runtime/Kinetic-web.zip'))
 for(const [name,bytes] of Object.entries(files)){
  assert.match(name,/^(?:\.dockerignore|Dockerfile|serve\.mjs|README\.md|inventory\.json|package\.json|site\/(?:index\.html|favicon\.svg|assets\/[\w-]+\.(?:css|woff2|js|json|mp4)))$/)
  const path=join(dir,name)
  mkdirSync(dirname(path),{recursive:true})
  writeFileSync(path,bytes)
 }
 // Intentionally unrelated file outside the public inventory.
 writeFileSync(join(dir,'site','private.txt'),'not served')
 child=spawn(process.execPath,['serve.mjs','--local'],{cwd:dir,env:{PORT:'0'},stdio:['ignore','pipe','pipe']})
 const ready=String((await once(child.stdout!,'data',{signal:AbortSignal.timeout(15000)}))[0])
 const port=ready.match(/on (\d+) ·/)?.[1]
 assert(port)
 base='http://127.0.0.1:'+port
})
after(async()=>{
 if(child&&child.exitCode===null){const done=once(child,'exit');child.kill();await done}
 if(dir)rmSync(dir,{recursive:true,force:true})
})

test('health, read-only routes, no station secrets and no upload or identity APIs',async()=>{
 assert.equal(await (await fetch(base+'/healthz')).text(),'ok')
 for(const path of ['/.env','/private.txt','/inventory.json','/serve.mjs','/api/status','/api/team/login','/api/task','/src/main.tsx']){
  assert.equal((await fetch(base+path)).status,404,path)
 }
 for(const method of ['POST','PUT','DELETE']){
  const r=await fetch(base+'/api/task',{method,body:'{}'})
  assert.equal(r.status,405)
 }
 const head=await fetch(base+'/?station&labels',{method:'HEAD'})
 assert.equal(head.status,200)
 assert.equal(await head.text(),'')
 assert.match(head.headers.get('content-security-policy')! ,/connect-src 'self'/)
 assert(!head.headers.get('set-cookie'))
 const r=await fetch(base+'/assets/field-ur5.json',{headers:{'accept-encoding':'gzip'}})
 assert.equal(r.headers.get('content-encoding'),'gzip')
 assert.equal((await r.json()).episodes.length,53)
 assert.equal((await fetch(base+'/assets/field-ur5.json',{headers:{'accept-encoding':'gzip','if-none-match':r.headers.get('etag')!}})).status,304)
})

test('actual camera media handles range requests and seeking through the last byte',async()=>{
 const name='/assets/field-ur5-16-1.mp4'
 const media=readFileSync('public'+name)
 for(const [range,start,end] of [['bytes=43-64',43,64],['bytes=-9',media.length-9,media.length-1],['bytes=100-',100,media.length-1]] as const){
  const r=await fetch(base+name,{headers:{range}})
  assert.equal(r.status,206)
  assert.equal(r.headers.get('content-range'),'bytes '+start+'-'+end+'/'+media.length)
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),media.subarray(start,end+1))
 }
 assert.equal((await fetch(base+name,{headers:{range:'bytes='+media.length+'-'}})).status,416)
})

async function session(t:TestContext){
 const browser=await chromium.launch({...(process.env.KINETIC_CHROME?{executablePath:process.env.KINETIC_CHROME}:{channel:'chrome'}),headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update']})
 const page=await browser.newPage({viewport:{width:1360,height:930},acceptDownloads:true})
 const errors:string[]=[]
 t.after(async()=>{await browser.close();assert.deepEqual(errors,[])})
 await page.route('**/*',r=>{
  const req=r.request()
  if(req.method()==='GET'&&req.url().startsWith(base+'/')&&!req.url().includes('/api/'))return r.continue()
  errors.push(req.method()+' '+req.url().slice(0,100))
  return r.abort()
 })
 page.on('pageerror',err=>errors.push(err.message.slice(0,120)))
 page.on('response',r=>{if(r.status()>=400)errors.push(r.url())})
 page.setDefaultTimeout(16000)
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
 const download=async(name:string)=>{
  const [file]=await Promise.all([page.waitForEvent('download'),click(name)])
  return readFileSync(await file.path())
 }
 return {page,click,download,browser}
}

test('new mobile visitor opens a log, handles an empty file, exports and resumes their decision',async t=>{
 const {page,click,download}=await session(t)
 await page.setViewportSize({width:390,height:844})
 await page.goto(base)
 await page.getByRole('link',{name:'Analyze my own data'}).click()
 assert.equal(await page.getByRole('link',{name:'Log in'}).count(),0)
 const upload=page.getByLabel('Robot action log')
 await upload.setInputFiles({name:'empty.csv',mimeType:'text/csv',buffer:Buffer.alloc(0)})
 await page.getByRole('alert').filter({hasText:'empty'}).waitFor()
 const csv=await download('Download example CSV')
 assert.equal(csv.toString().trim().split('\n').length,317)
 await upload.setInputFiles({name:'robot.csv',mimeType:'text/csv',buffer:csv})
 await page.getByRole('heading',{name:'robot.csv'}).waitFor()
 await click('Keep')
 const review=await download('Export review')
 assert.equal(JSON.parse(review.toString()).episodes[0].decision,'keep')
 await click('Undo')
 await page.getByLabel('Station input').setInputFiles({name:'saved.json',mimeType:'application/json',buffer:review})
 await page.getByText('Review complete',{exact:true}).waitFor()
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await click('Detailed audit')
 await download('Export report')
})

test('guests can confirm a real label, download only that episode and never see another guest’s decision',async t=>{
 const {page,click,download,browser}=await session(t)
 await page.goto(base)
 await page.getByRole('link',{name:'Try product'}).click()
 await page.getByText(/40 eligible · 0 confirmed/).waitFor()
 await click('Open my data')
 await click('Back to review')
 await page.getByText(/40 eligible · 0 confirmed/).waitFor()
 await click('Compare the cut')
 await page.waitForFunction(()=>Array.from(document.querySelectorAll<HTMLVideoElement>('.ml-pair video')).filter(v=>v.readyState>=2).length===2)
 await click('Close evidence')
 await click('Confirm label')
 await click('Prepare split')
 const split=unzipSync(await download('Download split ZIP'))
 const m=JSON.parse(strFromU8(split['manifest.json']))
 assert.equal(m.rows,316)
 assert(!m.draft)
 assert.equal(JSON.parse(strFromU8(split['training/grips.jsonl'])).verb,'return')
 const fresh=await browser.newPage()
 await fresh.goto(base+'/?station&set=ur5&episode=16&labels')
 await fresh.getByText(/40 eligible · 0 confirmed/).waitFor()
})

test('prepared LeRobot import works with or without saved inference and does not upload anything',async t=>{
 const {page,click}=await session(t)
 const folder=join(dir,'local-data')
 const {attach}=writeFixture(folder,'ur5',[15,16])
 const open=async()=>{
  await page.goto(base+'/?station=import')
  await page.getByLabel('Prepared LeRobot folder').setInputFiles(folder)
 }
 await open()
 await page.getByText(/Motion audit available/).click()
 await page.getByText(/no kinetic-labels.json/).waitFor()
 attach()
 await open()
 await page.getByText(/2 eligible/).waitFor()
 await click('Episode '+sparseId(16)+' Recovery')
 await page.waitForFunction(()=>{const v=document.querySelector<HTMLVideoElement>('.dk-film');return v&&v.currentSrc.startsWith('blob:')&&v.readyState>=2})
 await click('Compare the cut')
 await page.getByText('Return blue cube · F137–256 · 120 rows').waitFor()
})
