// Exercises the real on-device trainer in disposable, credential-free browser profiles.
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFileSync,existsSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {unzipSync,strFromU8} from 'fflate'
const root='.runtime/kinetic-vercel',base=root+'/public',out='.runtime/project-tests'
mkdirSync(out,{recursive:true})
const csp=JSON.parse(readFileSync(root+'/vercel.json')).headers.flatMap(r=>r.headers).find(h=>h.key==='Content-Security-Policy').value
const server=createServer((req,res)=>{
 const path=req.url.split('?')[0]
 const end=(s,b)=>{res.writeHead(s,{'content-type':'application/json'});res.end(JSON.stringify(b))}
 if(path==='/api/operator'){
  if(req.method==='GET')return end(200,{trial:{voice:4,actions:7,expires:Date.now()+99999}})
  if(req.headers['x-kinetic-access']==='trial'&&!req.headers.authorization)return end(429,{error:'Trial exhausted. Use a personal connection.'})
  return end(401,{error:'Test credential rejected.'})
 }
 if(!/^\/(train|review|cloud|studio|(?:assets|operator|templates)\/[\w.-]+|favicon.svg)?$/.test(path))return end(404,{})
 const name=path==='/'?'/index.html':path.includes('.')?path:path+'.html'
 if(!existsSync(base+name))return end(404,{})
 const bytes=readFileSync(base+name)
 const type={js:'application/javascript',html:'text/html',css:'text/css',json:'application/json',mp4:'video/mp4',wav:'audio/wav',vtt:'text/vtt',woff2:'font/woff2',svg:'image/svg+xml'}[name.split('.').pop()]||'application/octet-stream'
 res.writeHead(200,{'Content-Type':type,'Content-Length':bytes.length,...(path==='/studio'?{'Content-Security-Policy':csp}:{})})
 res.end(bytes)
})
server.listen(0,'127.0.0.1');await once(server,'listening')
const origin=process.env.STUDIO_CHECK_ORIGIN||'http://127.0.0.1:'+server.address().port
const browser=await chromium.launch({channel:'chrome'})
let page
const errors=[],requests=[]
async function fresh(width=1390){
 page=await browser.newPage({viewport:{width,height:946},acceptDownloads:true})
 page.setDefaultTimeout(12000)
 page.on('dialog',d=>d.accept())
 page.on('pageerror',e=>errors.push(e.message))
 page.on('request',r=>{if(r.method()==='POST')requests.push(r.url())})
 await page.goto(origin+'/studio')
 await page.getByText('Robot learning projects').waitFor()
}
const button=name=>page.getByRole('button',{name,exact:true}).first()
const click=name=>button(name).click()
const field=name=>page.getByLabel(name,{exact:true})
const text=str=>page.getByText(str,{exact:true}).first().waitFor()
async function shot(name){
 await page.screenshot({path:out+'/'+name+'.png'})
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Overflow '+name)
}
async function download(name,file){
 const got=page.waitForEvent('download')
 await click(name)
 await (await got).saveAs(out+'/'+file)
}
async function run(name,again=false){
 await click(again?'Refit both policies':'Train both policies')
 await page.getByText('Stop training').waitFor({state:'hidden',timeout:95000})
 await text('Held-out action error')
 await download('Download both policies',name+'.zip')
 const files=unzipSync(readFileSync(out+'/'+name+'.zip'))
 assert(!Object.values(files).some(x=>Buffer.from(x).includes('mock-personal-credential')))
 const r=JSON.parse(strFromU8(files['metrics.json']))
 console.log(name,r.counts.episodes,r.counts.heldEpisodes,r.counts.validationFrames,r.models.unfiltered.nmae,r.models.curated.nmae)
 return r
}
async function open(file){
 await field('Open exported project').setInputFiles(out+'/'+file)
 await text('Data & evidence')
}
const input='studio/templates/assembly.csv'
try{
 await fresh()
 await page.waitForFunction(()=>document.querySelector('video').readyState>=2)
 await shot('home')
 await click('New project')
 await field('Project name').fill('Assembly evaluation')
 await field('Import files').setInputFiles(input)
 await click('Inspect files')
 await text('Map channels')
 await field('cmd_1 name').fill('target_angle')
 await click('Lock mapping & split')
 await text('Evidence library')
 await field('Attach evidence').setInputFiles(['operator/kinetic-ur5-brief.pdf','public/assets/field-so101-0-0.mp4'])
 await field('kinetic-ur5-brief.pdf episode').selectOption('0')
 await field('field-so101-0-0.mp4 episode').selectOption('0')
 await shot('data')
 await click('Robot & task')
 await field('Robot name').fill('Bench arm')
 await field('Task instruction').fill('Align the fixture')
 await click('Apply profile & continue')
 await text('Episode review')
 assert(!await page.getByText(/red cylinder/i).count())
 await shot('manual')
 if(!process.env.STUDIO_CHECK_ORIGIN){
  await click('Connections')
  await click('Personal keys')
  await field('Inference API key').fill('mock-personal-credential')
  await page.getByLabel(/I can share/).check()
  await click('Test translation live')
  await text('Test credential rejected.')
  await click('Back to Review')
 }
 await click('Train & compare')
 const a=await run('assembly')
 await click('Review')
 await click('Hold')
 await page.getByLabel(/I checked this decision/).check()
 await click('Apply decision')
 await text('Remove decision')
 await click('Train & compare')
 const b=await run('hold',true)
 assert.equal(b.counts.heldEpisodes,1);assert.deepEqual(b.split,a.split)
 await shot('fit')
 await download('Export project','project.json')
 await download('Export with telemetry','assembly.kproject')
 const config=readFileSync(out+'/project.json','utf8')
 assert(!config.includes('mock-personal-credential'))
 assert(!readFileSync(out+'/assembly.kproject','utf8').includes('mock-personal-credential'))
 await click('Save project')
 await text('Saved')
 await page.reload()
 await click('Open')
 await click('History')
 await click('Open run')
 await text('Held-out action error')
 await click('Projects')
 await page.getByRole('button',{name:/The returning cylinder/}).click()
 await text('Episode review');await shot('ur5')
 if(!process.env.STUDIO_CHECK_ORIGIN){
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('Denied','NotAllowedError'))})
  await click('Record note')
  await text('Microphone unavailable. Choose an audio file instead.')
  await click('Ask live with sample')
  await text('Trial exhausted. Use a personal connection.')
  assert.equal(await button('Use reviewer draft').count(),0)
  await page.getByLabel('Choose operator audio').setInputFiles('operator/samples/question14.wav')
  await page.getByLabel('Your operator note').waitFor()
  await click('Clear note')
 }
 await click('Train & compare')
 const original=await run('ur5-audit')
 assert.equal(original.counts.heldEpisodes,8)
 await click('Review')
 await click('Use reviewer draft')
 await page.getByLabel(/I checked this decision/).check()
 await click('Apply decision')
 await text('Remove decision')
 await click('Disputed pick · 20')
 await page.getByText(/Red moved, but/).waitFor()
 await click('Use saved correction')
 await page.getByLabel(/I checked this decision/).check()
 await click('Apply decision')
 await text('Remove decision')
 await click('Train & compare')
 const ur=await run('ur5',true)
 assert.deepEqual(ur.split,original.split);assert.deepEqual(ur.models.unfiltered,original.models.unfiltered)
 assert.equal(ur.counts.episodes,53);assert.equal(ur.operator.decisions.length,9);assert.equal(ur.counts.heldEpisodes,7)
 await download('Export with telemetry','ur5.kproject')
 await fresh(390);await shot('mobile')
 await page.getByRole('button',{name:/The first grasp/}).click()
 await text('Episode review');await shot('so101')
 await click('Train & compare')
 assert.equal((await run('so101')).counts.episodes,50)
 await fresh()
 await open('project.json')
 await field('Import files').setInputFiles({name:'assembly.csv',mimeType:'text/csv',buffer:Buffer.from(readFileSync(input,'utf8').replace('0.02,','0.03,'))})
 await click('Reconnect by fingerprint')
 await page.getByText(/Different data or split/).waitFor()
 await field('Import files').setInputFiles(input)
 await click('Reconnect by fingerprint')
 await text('Evidence library')
 await click('Train & compare')
 assert.deepEqual((await run('reconnected')).models,b.models)
 await fresh()
 await open('assembly.kproject')
 await click('Train & compare')
 assert.deepEqual((await run('portable')).models,b.models)
 assert.deepEqual(errors,[])
 assert.equal(requests.length,process.env.STUDIO_CHECK_ORIGIN?0:2)
 console.log('Passed Studio import, credential isolation, custom refit, both robots, mobile, local storage and fresh-browser replay')
} catch(e){
 console.error('Browser errors',errors)
 if(page){console.error((await page.locator('body').innerText()).slice(-1300));await page.screenshot({path:out+'/error.png'})}
 throw e
} finally{await browser.close();server.closeAllConnections();server.close()}
