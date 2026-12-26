import {test,before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync,readdirSync,existsSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {spawn,spawnSync,type ChildProcess} from 'node:child_process'
import {chromium} from 'playwright-core'
import {unzipSync,strFromU8} from 'fflate'
import {writeFixture,sparseId} from '../robotics/relayout.ts'

let base='',dir='',child:ChildProcess
before(async()=>{
 dir=mkdtempSync(join(tmpdir(),'kinetic-public-'))
 const files=unzipSync(readFileSync('.runtime/Kinetic-web.zip'))
 for(const [name,bytes] of Object.entries(files)){
  assert.match(name,/^(?:\.dockerignore|Dockerfile|serve\.mjs|README\.md|inventory\.json|package\.json|site\/(?:index\.html|favicon\.svg|assets\/Kinetic-labeler\.zip|assets\/[\w-]+\.(?:css|woff2|js|json|mp4)))$/)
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
 const context=await browser.newContext({viewport:{width:1360,height:930},acceptDownloads:true})
 const page=await context.newPage()
 const errors:string[]=[]
 t.after(async()=>{await browser.close();assert.deepEqual(errors,[])})
 await context.route('**/*',r=>{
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
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('link',{name:'Download labeler'}).click()])
 assert.equal(download.suggestedFilename(),'Kinetic-labeler.zip')
 assert.deepEqual(readFileSync(await download.path()),readFileSync(join(dir,'site','assets','Kinetic-labeler.zip')))
 attach()
 await open()
 await page.getByText(/2 eligible/).waitFor()
 await click('Episode '+sparseId(16)+' Recovery')
 await page.waitForFunction(()=>{const v=document.querySelector<HTMLVideoElement>('.dk-film');return v&&v.currentSrc.startsWith('blob:')&&v.readyState>=2})
 await click('Compare the cut')
 await page.getByText('Return blue cube · F137–256 · 120 rows').waitFor()
})

test('the standalone desktop download verifies real recordings offline and requires both opt-ins before any paid calls',async()=>{
 const r=await fetch(base+'/assets/Kinetic-labeler.zip')
 assert.equal(r.headers.get('content-type'),'application/zip')
 assert.match(r.headers.get('content-disposition')!,/^attachment;/)
 const bundle=unzipSync(new Uint8Array(await r.arrayBuffer()))
 assert.deepEqual(Object.keys(bundle).sort(),['README.md','ZOD-LICENSE.txt','field.py','label.mjs'])
 const desktop=join(dir,'desktop'),data=join(dir,'my data')
 mkdirSync(desktop)
 for(const [path,b] of Object.entries(bundle))writeFileSync(join(desktop,path),b)
 const {attach}=writeFixture(data,'ur5',[15,16])
 const block=join(desktop,'offline.mjs')
 writeFileSync(block,'globalThis.fetch=()=>process.exit(95)')
 const run=(...args:string[])=>spawnSync(process.execPath,['--import','./offline.mjs','label.mjs',data,...args],{
  encoding:'utf8',cwd:desktop,env:{PATH:process.env.PATH},stdio:['ignore','pipe','pipe'],timeout:20000
 })
 const check=run()
 assert.equal(check.status,0,check.stderr)
 const plan=JSON.parse(check.stdout.slice(0,check.stdout.lastIndexOf('}')+1))
 assert.equal(plan.savedLabels,0)
 assert.equal(plan.pairedCuts,1)
 assert.equal(plan.verifiedClips,4)
 for(const flags of [['--use-credits'],['--send-crops'],['--preview','--use-credits','--send-crops'],['--use-credits','--send-crops','--limit-inr','10']]){
  assert.equal(run(...flags).status,1)
 }
 assert(!existsSync(join(desktop,'.runtime')))
 const preview=run('--preview')
 assert.equal(preview.status,0,preview.stderr)
 const html=readFileSync(join(desktop,readdirSync(desktop).find(f=>f.endsWith('.html'))!),'utf8')
 assert.equal(html.match(/data:image\/jpeg;base64,/g)?.length,plan.wristCrops+2*plan.pairedCuts)
 assert(!html.includes('<script'))
 const missing=run('--cached')
 assert.equal(missing.status,1)
 assert.match(missing.stderr,/No cached result/)
 assert(!existsSync(join(data,'kinetic-labels.json')))
 attach()
 const labels=readFileSync(join(data,'kinetic-labels.json'))
 assert.match(run('--check').stdout,/"savedLabels": 2/)
 assert.equal(run('--cached').status,1)
 assert.deepEqual(readFileSync(join(data,'kinetic-labels.json')),labels)
})

async function storeReview(page:import('playwright-core').Page,name:string){
 await page.getByRole('button',{name:'Save project',exact:true}).click()
 await page.getByLabel('Project name').fill(name)
 await page.getByRole('button',{name:'Save in this browser',exact:true}).click()
 await page.getByText('Saved',{exact:true}).waitFor()
 assert.match(page.url(),/station=project&id=[a-f0-9-]{36}$/)
 assert(!page.url().includes(encodeURIComponent(name)))
}

test('local projects persist opt-in mobile reviews, protect other tabs and delete only the requested copy',async t=>{
 const {page,click,download}=await session(t)
 await page.setViewportSize({width:390,height:844})
 await page.goto(base+'/?station=projects')
 await page.getByRole('link',{name:'Open my data'}).click()
 await click('Use a real UR5 log')
 await click('Add note')
 await page.getByLabel('Review note').fill('First run')
 await storeReview(page,'December batch')
 const address=page.url(),other=await page.context().newPage()
 await other.goto(address)
 await other.getByText('Saved',{exact:true}).waitFor()
 await click('Keep')
 await page.getByText('Saved',{exact:true}).waitFor()
 await other.getByRole('button',{name:'Exclude',exact:true}).click()
 await other.getByRole('alert').filter({hasText:'another tab'}).waitFor()
 await other.getByRole('alert').getByRole('button',{name:'Save a copy'}).click()
 await other.getByRole('button',{name:'Save in this browser'}).click()
 await other.getByText('Saved',{exact:true}).waitFor()
 await other.close()
 await page.goto(base+'/?station=projects')
 await page.getByText('December batch (copy)',{exact:true}).waitFor()
 await page.getByLabel('Search projects').fill('(copy)')
 assert.equal(await page.locator('.kp-project').count(),1)
 await click('Delete December batch (copy)')
 await click('Cancel')
 await click('Delete December batch (copy)')
 await click('Delete project')
 await page.getByText(/No matching projects/).waitFor()
 await click('Clear search')
 await page.getByRole('link',{name:'Resume'}).click()
 const restored=JSON.parse((await download('Export review')).toString())
 assert.equal(restored.episodes[0].decision,'keep')
 assert.equal(restored.episodes[0].note,'First run')
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
})

test('an independent saved copy can replay a prepared folder, reopen a pending episode and export the confirmed recovery',async t=>{
 const {page,click,download}=await session(t)
 const folder=join(dir,'save-then-move')
 writeFixture(folder,'ur5',[15,16]).attach()
 writeFileSync(join(folder,'unrelated.mp4'),'unrelated')
 await page.goto(base+'/?station=import')
 await page.getByLabel('Prepared LeRobot folder').setInputFiles(folder)
 await click('Episode '+sparseId(16)+' Recovery')
 await storeReview(page,'Testing real cameras')
 rmSync(folder,{recursive:true})
 await page.reload()
 await page.waitForFunction(()=>{const v=document.querySelector<HTMLVideoElement>('.dk-film');return v&&v.currentSrc.startsWith('blob:')&&v.readyState>=2})
 await click('Compare the cut')
 await page.getByText('Return blue cube · F137–256 · 120 rows').waitFor()
 await click('Close evidence')
 await click('Confirm label')
 await page.getByText('Saved',{exact:true}).waitFor()
 await page.goto(base+'/?station=projects')
 await page.getByRole('link',{name:'1 pending'}).click()
 await page.getByLabel('Filter episodes').waitFor()
 assert.equal(await page.getByLabel('Filter episodes').inputValue(),'pending')
 assert.equal(await page.locator('.dk-episode').count(),1)
 await click('Prepare split')
 const split=unzipSync(await download('Download split ZIP'))
 assert.equal(JSON.parse(strFromU8(split['manifest.json'])).rows,316)
 assert.equal(JSON.parse(strFromU8(split['training/grips.jsonl'])).verb,'return')
})

test('the landing monitor plays synced UR5 footage, supports reduced motion and opens the selected frame in review',async t=>{
 const {page,click}=await session(t)
 await page.emulateMedia({reducedMotion:'reduce'})
 await page.goto(base)
 const seek=page.getByLabel('Recovery preview frame')
 const pinned=async(n:number)=>{
  await page.waitForFunction(target=>{
   const videos=Array.from(document.querySelectorAll<HTMLVideoElement>('.rp-views video'))
   return videos.length===2&&videos.every(v=>v.readyState>=2&&v.paused&&!v.seeking&&Math.floor(v.currentTime*30)===target)
  },n)
  assert.equal(await seek.inputValue(),String(n))
 }
 await pinned(155)
 await click('Play recovery preview')
 await page.waitForFunction(()=>{
  const [a,b]=document.querySelectorAll<HTMLVideoElement>('.rp-views video')
  return !a.paused&&!b.paused&&a.currentTime>5.5&&Math.abs(a.currentTime-b.currentTime)<.06
 })
 await click('Pause recovery preview')
 await click('Jump to grip command')
 await pinned(137)
 await seek.press('ArrowRight')
 await pinned(138)
 await page.setViewportSize({width:390,height:844})
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await page.getByRole('link',{name:'Inspect frame',exact:true}).click()
 await page.waitForFunction(()=>{
  const v=document.querySelector<HTMLVideoElement>('.dk-film')
  return v?.readyState&&v.readyState>=2&&!v.seeking&&Math.floor(v.currentTime*30)===138
 })
 assert.equal(await page.getByLabel('Episode playhead').inputValue(),'138')
})

test('a guest inspects exact evidence from their prepared folder and reuses matching reference predictions entirely in the browser',async t=>{
 const {page,click,download}=await session(t)
 const folder=join(dir,'matching')
 writeFixture(folder,'ur5',[15,16])
 await page.goto(base+'/?station=import')
 await page.getByLabel('Prepared LeRobot folder').setInputFiles(folder)
 await click('Add note')
 await page.getByLabel('Review note').fill('Check this grip')
 await click('Keep')
 await page.setViewportSize({width:390,height:844})
 await click('Inspect evidence')
 const dialog=page.getByRole('dialog',{name:'Camera evidence'})
 await dialog.getByText(/5 selected images/).waitFor()
 assert.equal(await dialog.getByText('Local station').count(),0)
 await dialog.getByLabel('Evidence selection').selectOption('3')
 await dialog.getByText('Before and after the cut').waitFor()
 await dialog.getByRole('img',{name:/after crop/}).waitFor()
 assert.equal(await dialog.getByRole('img').count(),2)
 assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
 await dialog.getByRole('button',{name:'Open frame'}).last().click()
 await page.waitForFunction(()=>{
  const v=document.querySelector<HTMLVideoElement>('.dk-film')
  return v&&v.currentSrc.startsWith('blob:')&&v.readyState>=2&&!v.seeking&&Math.floor(v.currentTime*30)===0
 })
 assert.equal(await page.getByLabel('Episode playhead').inputValue(),'0')
 await click('Inspect evidence')
 await click('Use saved Sarvam predictions')
 await page.getByText('2 eligible · 0 confirmed',{exact:true}).waitFor()
 const labels=JSON.parse((await download('Download labels')).toString())
 assert.equal(labels.labels[1].proposed.kind,'recovery')
 assert.equal(labels.labels[1].episode,sparseId(16))
 const review=JSON.parse((await download('Export review')).toString())
 assert.equal(review.episodes[0].note,'Check this grip')
 assert.equal(review.episodes[0].decision,'keep')
 assert.equal(review.episodes[0].accepted,undefined)
 await click('Confirm label')
 await storeReview(page,'Recovered from real cameras')
 await page.reload()
 await page.getByText('2 eligible · 1 confirmed',{exact:true}).waitFor()
})

test('the two-episode example contains real camera files and can be labelled, downloaded and reopened',async t=>{
 const {page,click,download}=await session(t)
 await page.goto(base+'/?station=import')
 const files=unzipSync(await download('Download example folder'))
 assert.equal(Object.keys(files).length,6)
 assert.match(strFromU8(files['README.txt']),/CC BY 4.0/)
 const pack=JSON.parse(strFromU8(files['field-ur5-cut.json']))
 assert.equal(pack.frames,745)
 assert.deepEqual(pack.episodes.map((c:any)=>c.id),[15,16])
 for(const e of pack.episodes)for(const camera of e.cameras)
  assert.deepEqual(Buffer.from(files[camera.file]),readFileSync('public/assets/'+camera.file))
 await click('Open a real UR5 pair')
 await page.getByText('Episode 16',{exact:true}).first().waitFor()
 await click('Inspect evidence')
 await click('Use saved Sarvam predictions')
 await page.getByText('2 eligible · 0 confirmed',{exact:true}).waitFor()
 const result=await download('Download labels')
 const folder=join(dir,'example-restored')
 mkdirSync(folder)
 for(const [name,data] of Object.entries(files))writeFileSync(join(folder,name),data)
 writeFileSync(join(folder,'kinetic-labels.json'),result)
 await page.goto(base+'/?station=import')
 await page.getByLabel('Prepared LeRobot folder').setInputFiles(folder)
 await page.getByText('2 eligible · 0 confirmed',{exact:true}).waitFor()
 await click('Episode 16 Recovery')
 await page.locator('.ml-copy').filter({hasText:'Return the blue cube'}).waitFor()
})
