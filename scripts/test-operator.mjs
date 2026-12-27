// Test the built public edition in a disposable local browser without using provider credentials.
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFileSync,writeFileSync} from 'node:fs'
import {unzipSync} from 'fflate'
import assert from 'node:assert/strict'
const base='.runtime/kinetic-vercel/public'
const server=createServer((req,res)=>{
 const path=req.url.split('?')[0]
 if(!/^\/(train|review|cloud|(?:assets|operator)\/[\w.-]+|favicon.svg)?$/.test(path)){res.writeHead(404);return res.end()}
 const name=path==='/'?'/index.html':path.includes('.')?path:path+'.html'
 const bytes=readFileSync(base+name)
 const type={js:'application/javascript',html:'text/html',css:'text/css',mp4:'video/mp4',wav:'audio/wav',vtt:'text/vtt',woff2:'font/woff2',svg:'image/svg+xml'}[name.split('.').pop()]||'application/octet-stream'
 res.writeHead(200,{'Content-Type':type,'Content-Length':bytes.length})
 res.end(bytes)
})
server.listen(0,'127.0.0.1');await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const browser=await chromium.launch({channel:'chrome'})
try{
 const page=await browser.newPage({viewport:{width:1380,height:970}})
 const errs=[]
 page.setDefaultTimeout(8500)
 page.on('pageerror',e=>errs.push(e.message))
 await page.goto(origin+'/cloud#cowork')
 await page.getByText('UR5 · 53 episodes').click()
 await page.getByText(/4043 validation frames/).waitFor()
 await page.getByText('SO-101 · 50 episodes').click()
 await page.getByText(/4049 validation frames/).waitFor()
 await page.goto(origin+'/review#studio')
 await page.waitForFunction(()=>document.querySelector('video[aria-label^="Hindi"]')?.readyState>=1)
 await page.goto(origin+'/review#voice')
 await page.getByText(/Should we mark this as hold/).waitFor()
 assert.equal(await page.getByText('Use reviewer draft').count(),0)
 await page.goto(origin)
 await page.getByText('Correct a label',{exact:true}).click()
 await page.getByText('Review the pick sequence').waitFor()
 await page.waitForFunction(()=>document.querySelector('video').readyState>1)
 await page.screenshot({path:'.runtime/operator-desktop.png',fullPage:true})
 const check=page.getByRole('checkbox',{name:/checked the footage/})
 const save=page.getByRole('button',{name:'Save and include'})
 assert(await save.isDisabled())
 for(const code of await page.getByLabel('Operator language').locator('option').evaluateAll(ops=>ops.map(t=>t.value))){
  await page.getByLabel('Operator language').selectOption(code)
  assert(await check.isEnabled(),code)
 }
 await page.getByLabel('Training episode').selectOption('14')
 assert(await check.isDisabled())
 await page.getByRole('button',{name:'Voice Agents',exact:true}).click()
 await page.getByText('Use reviewer draft').click()
 assert(await check.isDisabled())
 await page.getByText('Load example procedure for episode 14').click()
 assert(await check.isEnabled())
 await page.getByLabel('Training episode').selectOption('20')
 await page.getByText('Load example procedure for episode 20').click()
 await page.getByLabel('Choose operator audio').setInputFiles('operator/samples/note20.wav')
 await page.getByLabel('Your operator note').waitFor()
 assert(await page.getByText('Run Dictate',{exact:true}).isDisabled())
 await page.getByText('Clear note',{exact:true}).click()
 await page.getByText('Use Dictate draft').click()
 assert.match(await page.getByLabel('Operator correction').inputValue(),/red cylinder and then the blue cube/)
 assert(await check.isEnabled())
 assert(await save.isDisabled())
 await page.getByLabel('Operator language').selectOption('en-IN')
 await page.getByLabel('Operator correction').fill('Do not place the red cylinder in the box.')
 assert(await check.isDisabled())
 await page.getByLabel('Operator language').selectOption('ta-IN')
 await page.setViewportSize({width:390,height:844})
 await page.screenshot({path:'.runtime/operator-mobile.png',fullPage:true})
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await check.check()
 await save.click()
 await page.reload()
 const train=page.getByText('Train with my review',{exact:true})
 await train.click()
 await page.waitForSelector('#impact')
 const impact=await page.locator('#impact').innerText()
 console.log(impact)
 assert.match(impact,/7 now · 36 episodes/)
 await page.locator('#reference').click()
 await page.waitForSelector('#results:not([hidden])',{timeout:120000})
 const [download]=await Promise.all([page.waitForEvent('download'),page.click('#zip')])
 const data=readFileSync(await download.path())
 const files=unzipSync(data)
 const report=JSON.parse(Buffer.from(files['metrics.json']).toString())
 assert.equal(report.counts.validationFrames,4043)
 assert.deepEqual(report.review.restored,[20])
 assert.equal(report.counts.heldEpisodes,7)
 assert(!report.review.overrides[0].instruction.includes('Return'))
 assert.deepEqual(errs,[])
 console.log('reviewed',report.counts,report.models.curated.nmae)
 writeFileSync('.runtime/operator-fit.zip',data)
}finally{
 await browser.close();server.close()
}
