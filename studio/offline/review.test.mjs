// Offline browser integration. No external HTTP server, account, provider, or persistent profile.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {unzipSync} from 'fflate'
import {chromium} from 'playwright-core'

const html=readFileSync(process.argv[2]||'.runtime/Kinetic-Train.html')
const manifest=JSON.parse(readFileSync(new URL('../reference/decisions.json',import.meta.url)))
const key='kinetic.review.v1'
const home='https://kinetic.invalid/train'
const url=home+'?review=1'
const choice={id:20,action:'keep',instruction:'Place the red cylinder and blue cube in the storage box.',source:'Local operator',reason:'Removed unsupported wording'}
const input={version:1,dataset:manifest.dataset,telemetrySHA256:manifest.telemetrySHA256,decisions:[
 choice,
 {...choice,id:14,action:'hold',reason:'Check recovery <b>again</b>'},
 {...choice,id:50,instruction:'Place the blue cube in the storage box.'}
]}
const browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking']})
try{
 const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:390,height:840}})
 const unexpected=[]
 await context.route('**/*',route=>{
  const request=route.request()
  if(request.method()==='GET'&&[home,url].includes(request.url()))
   return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
  unexpected.push(request.url().slice(0,80))
  return route.abort()
 })
 const page=await context.newPage()
 const failures=[]
 page.on('pageerror',error=>failures.push(error.message.slice(0,140)))
 const put=value=>page.evaluate(([key,value])=>localStorage.setItem(key,JSON.stringify(value)),[key,value])
 const text=selector=>page.locator(selector).innerText()
 const trigger=async selector=>{
  await page.click(selector)
  await page.waitForFunction(()=>!document.querySelector('#results').hidden||document.querySelector('#log').textContent,undefined,{timeout:120000})
  assert.equal(await text('#log'),'')
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#zip')])
  const zip=unzipSync(readFileSync(await file.path()))
  const string=name=>Buffer.from(zip[name]).toString()
  for(const line of string('SHA256SUMS').trim().split('\n')){
   const [hash,name]=line.split('  ')
   assert.equal(createHash('sha256').update(zip[name]).digest('hex'),hash)
  }
  return {zip,string,metrics:JSON.parse(string('metrics.json'))}
 }
 await page.goto(home)
 assert.equal(await page.locator('#openReview').getAttribute('href'),'/review')
 assert.equal(await page.locator('#openReview').isVisible(),true)
 assert.equal(await page.locator('#human').isVisible(),false)
 await page.goto(url)
 assert.equal(await page.locator('#reference').isDisabled(),true)
 assert.match(await text('#reviewWarning'),/No local decisions/)
 const bad=[null,{}, {...input,dataset:'other'}, {...input,version:2}, {...input,decisions:[]},
  {...input,telemetrySHA256:'0'.repeat(64)},{...input,decisions:[choice,choice]},
  {...input,decisions:manifest.split.train.map(id=>({...choice,id,action:'hold'}))},
  ...[{id:5},{id:53},{id:'20'},{id:20.1},{action:'skip'},{source:'a'.repeat(81)},
   {instruction:'😀'.repeat(251)},{reason:'b'.repeat(241)},{reason:'unsafe\u200e'},{reason:'bad\nline'},
   {unexpected:'leak'}].map(replace=>({...input,decisions:[{...choice,...replace}]}))]
 assert(await page.evaluate(bad=>bad.every(item=>{
  try{reviewPlan(JSON.stringify(item));return false}catch{return true}
 }),bad))
 await put({...input,decisions:[{...choice,id:manifest.split.validation[0]}]})
 await page.reload()
 assert.match(await text('#reviewWarning'),/Validation stays fixed/)
 assert.equal(await page.locator('#reference').isDisabled(),true)
 await page.click('#demo')
 await page.waitForFunction(()=>!document.querySelector('#run').disabled)
 assert.equal(await page.locator('#reference').isDisabled(),true)
 await put(input)
 await page.reload()
 assert.equal(await page.locator('#reference').isEnabled(),true)
 assert.match(await text('#impact'),/8 saved holds → 7 now · 36 episodes/)
 await page.locator('#reviewPlan summary').click()
 assert.equal(await page.locator('#decisionList li').count(),3)
 assert.equal(await page.locator('#decisionList b').count(),0)
 assert.match(await text('#decisionList'),/Check recovery <b>again<\/b>/)
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
 await put({...input,decisions:[choice]})
 await page.click('#reference')
 assert.match(await text('#reviewWarning'),/Review changed/)
 assert.equal(await page.locator('#reference').isDisabled(),true)
 await put(input)
 await page.reload()
 const {zip,string,metrics:m}=await trigger('#reference')
 assert.deepEqual(JSON.parse(string('review.json')),input)
 assert.deepEqual(m.review.overrides,input.decisions)
 assert.equal(m.review.mode,'human')
 assert.equal(m.review.liveRequests,0)
 assert.deepEqual(m.review.addedHolds,[14])
 assert.deepEqual(m.review.restored,[20,50])
 assert.deepEqual(m.split,manifest.split)
 assert.equal(m.counts.validationFrames,4043)
 assert.equal(m.counts.validationHeldEpisodes,3)
 assert.equal(m.counts.heldEpisodes,7)
 assert.equal(m.counts.curatedEpisodes,36)
 assert.equal(m.counts.heldFrames,manifest.episodes.filter(e=>m.review.appliedHolds.includes(e.id)).reduce((n,e)=>n+e.frames,0))
 assert.equal(m.counts.curatedFrames,m.counts.trainFrames-m.counts.heldFrames-m.counts.idleFrames)
 assert(Math.abs(m.models.unfiltered.nmae-manifest.referenceErrors.unfiltered)<.001)
 assert(zip['policy.npz']&&zip['unfiltered.npz'])
 assert.match(string('SHA256SUMS'),/  review.json\n/)
 assert.match(string('SHA256SUMS'),/  instructions.json\n/)
 const labels=JSON.parse(string('instructions.json')).training
 assert.deepEqual(labels.map(l=>l.id),manifest.split.train)
 assert.equal(labels.find(l=>l.id===20).instruction,choice.instruction)
 assert.equal(labels.find(l=>l.id===20).savedHold,'Unsupported return wording')
 assert.equal(labels.find(l=>l.id===14).action,'hold')
 for(const episode of manifest.episodes){
  if(!input.decisions.some(row=>row.id===episode.id)){
   assert.deepEqual(m.review.decisions.find(item=>item.id===episode.id),episode)
  }
 }
 assert.match(await text('#reviewInfo'),/36 episodes/)
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
 console.log('Reviewed UR5',m.counts.curatedFrames,'training frames, normalized errors',m.models.unfiltered.nmae,m.models.curated.nmae)
 // Reviewed sessions may also train on local files. Their data must never inherit review choices.
 await page.click('#demo')
 await page.waitForFunction(()=>!document.querySelector('#run').disabled)
 const custom=await trigger('#run')
 assert.equal(custom.metrics.review,undefined)
 assert.equal(custom.zip['review.json'],undefined)
 assert.equal(custom.zip['instructions.json'],undefined)
 assert(!custom.string('metrics.json').includes(choice.reason))
 assert.equal(await page.locator('#reviewInfo').isVisible(),false)
 await page.goto(home)
 assert.equal(await page.locator('#human').isVisible(),false)
 assert.equal(await page.locator('#holds').isVisible(),true)
 assert.equal(await page.locator('#reference').isEnabled(),true)
 assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key),input)
 assert.deepEqual(unexpected,[])
 assert.deepEqual(failures,[])
 console.log('Review isolation, invalid inputs, stale edits, decision export and fixed validation passed.')
 await context.close()
}finally{await browser.close()}
