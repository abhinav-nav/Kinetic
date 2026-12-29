// Exercise the shipped site in isolated browser contexts. Never send operator requests.
import {unzipSync,strFromU8} from 'fflate'
import {chromium} from 'playwright-core'
import {existsSync,mkdirSync,readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
const live=process.env.STUDIO_CHECK_ORIGIN
const origin=live||'http://127.0.0.1:8689'
const out='.runtime/evidence/'+(live?'production':'build')
const root='.runtime/kinetic-vercel'
mkdirSync(out,{recursive:true})
const csp=JSON.parse(readFileSync(root+'/vercel.json')).headers.flatMap(r=>r.headers).find(h=>h.key==='Content-Security-Policy').value
const b=await chromium.launch({channel:'chrome'})
const problems=[]
async function open(path,width=1400,height=960){
 const page=await b.newPage({viewport:{width,height},acceptDownloads:true})
 page.setDefaultTimeout(13000)
 page.on('pageerror',e=>problems.push(e.message))
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url())
  if(route.request().method()!=='GET'){problems.push('Unexpected write '+u.pathname);return route.abort()}
  if(live||u.origin!==origin)return route.continue()
  const p=u.pathname
  if(p==='/api/operator')return route.fulfill({json:{trial:{voice:4,actions:7,expires:Date.now()+99999}}})
  const file=root+'/public'+(p==='/'?'/index.html':p.includes('.')?p:p+'.html')
  if(!existsSync(file))return route.fulfill({status:404})
  if(file.endsWith('.mp4')){
   const raw=readFileSync(file)
   const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'')
   if(range){
    const start=Number(range[1]),end=Math.min(raw.length-1,range[2]?Number(range[2]):raw.length-1)
    if(start>end)return route.fulfill({status:416})
    return route.fulfill({status:206,body:raw.subarray(start,end+1),contentType:'video/mp4',
     headers:{'Accept-Ranges':'bytes','Content-Range':'bytes '+start+'-'+end+'/'+raw.length}})
   }
  }
  return route.fulfill({path:file,headers:file.endsWith('.html')?{'Content-Security-Policy':csp}:{}})
 })
 await page.goto(origin+path,{waitUntil:'domcontentloaded'})
 return page
}
async function shot(page,file){
 await page.evaluate(()=>document.fonts.ready)
 await page.screenshot({path:out+'/'+file+'.png'})
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
 assert.ok(overflow<=1,file+' overflow '+overflow)
}
async function reveal(page,name){
 await page.locator(name).evaluate(el=>window.scrollTo({top:el.getBoundingClientRect().top+window.scrollY-86,behavior:'instant'}))
}
async function oneClick(w,id){
 const p=await open(id===20?'/':'/?hold=50#benchmarks',w,965)
 const start=Date.now()
 try{
  if(id===20)await p.route('**/field-ur5-20-1.mp4',r=>r.abort())
  const action=id===20?'Run training comparison':'Train on device'
  await p.getByRole('link',{name:action,exact:true}).click()
  await p.waitForURL(new RegExp('/run'+(id===50?'\\?episode=50':'')+'$'))
  await p.getByRole('button',{name:'Stop training'}).waitFor()
  if(w===390){
   await p.getByRole('button',{name:'Stop training'}).click()
   await p.getByRole('button',{name:'Retry',exact:true}).click()
  }
  if(id===20){
   const retry=p.getByRole('button',{name:'Retry camera'})
   await retry.waitFor()
   await p.getByRole('button',{name:/^Prior/}).click()
   await p.waitForFunction(()=>document.querySelector('.rc-film video')?.readyState>=1)
   await p.getByRole('button',{name:/^Red ·/}).click()
   await retry.waitFor()
   await p.unroute('**/field-ur5-20-1.mp4')
   await retry.click()
   await p.waitForFunction(()=>Math.abs(document.querySelector('.rc-film video')?.currentTime-153/30)<.04)
  }
  await shot(p,'running-'+w)
  await p.locator('.rc-ready,[role=alert]').first().waitFor({timeout:150000})
  await shot(p,'result-'+w)
  const output=await p.locator('.rc-run').innerText()
  assert.match(output,/Verified on this device/i)
  assert.match(output,new RegExp((id===20?'522':'490')+' frames'))
  console.log('Trained',id,w,Math.round((Date.now()-start)/100)/10,'seconds',output.split('Normalized')[0].trim())
  const saving=p.waitForEvent('download',{timeout:16000})
  await p.getByRole('button',{name:'Download policies and project'}).click()
  const file=await (await saving).path()
  const payload=unzipSync(readFileSync(file))
  const proof=JSON.parse(strFromU8(payload['comparison.json']))
  assert.equal(proof.audit.id,id)
  const reports=['eight-holds.zip','restored.zip'].map(key=>{
   const archive=unzipSync(payload[key])
   for(const model of ['unfiltered','policy'])assert(archive[model+'.npz']?.length>0)
   return JSON.parse(strFromU8(archive['metrics.json']))
  })
  assert.deepEqual(reports[0].split,reports[1].split)
  assert.equal(reports[1].counts.curatedFrames-reports[0].counts.curatedFrames,proof.scores.frames)
  assert.equal(reports[0].models.curated.nmae,proof.scores.before)
  assert.equal(reports[1].models.curated.nmae,proof.scores.after)
  const project=JSON.parse(strFromU8(payload['restored.kproject']))
  assert.equal(project.project.decisions.filter(d=>d.action==='hold').length,7)
  assert.equal(project.project.snapshot,proof.snapshot)
  const studio=await open(id===20?'/studio':'/studio?new=1',w)
  try{
   const zip={name:'comparison.zip',mimeType:'application/zip',buffer:readFileSync(file)}
   if(id===20)await studio.getByLabel('Open exported project',{exact:true}).setInputFiles(zip)
   else{
    // A blank new workspace has no edits to discard. Playwright dismisses any confirmation.
    await studio.getByLabel('Import files',{exact:true}).setInputFiles(zip)
    await studio.getByRole('button',{name:'Inspect files',exact:true}).click()
   }
   await studio.getByRole('button',{name:'Connect reference cameras'}).click()
   const episode=studio.getByLabel('Review episode',{exact:true})
   assert.equal(await episode.inputValue(),String(id))
   await studio.waitForFunction(()=>[...document.querySelectorAll('video')].some(v=>v.readyState>=1))
   await shot(studio,'comparison-review-'+id)
  }finally{await studio.close()}
  assert(await p.evaluate(()=>localStorage.length===0))
 }catch(e){
  console.error((await p.locator('body').innerText()).slice(-1050))
  throw e
 }finally{await p.close()}
}

try{
 if(process.argv.includes('--train')){
  await oneClick(1400,20);await oneClick(390,50)
 }else for(const w of [1400,390,320,820,1024]){
  const p=await open('/',w,w<500?844:960)
  const button=name=>p.getByRole('button',{name,exact:true}).first()
  const play=async id=>p.waitForFunction(id=>{
   const v=document.querySelector('.ev-main')
   return v?.src.endsWith('-'+id+'-1.mp4')&&v.readyState>1&&v.currentTime>0&&!v.paused
  },id)
  await play(20)
  await button('Pause recording').click()
  await shot(p,'home-'+w)
  const sv=p.locator('#sarvam')
  const stage=name=>sv.locator('.sv-bar button').filter({hasText:name}).click()
  assert(await sv.getByRole('heading',{level:2,name:'Powered by Sarvam'}).isVisible())
  assert(await p.evaluate(()=>{
   const y=selector=>document.querySelector(selector).getBoundingClientRect().top
   return y('#sarvam')<innerHeight/2&&y('#sarvam')<y('.ev-case')&&y('.ev-case')<y('#sarvam-tools')&&y('#sarvam-tools')<y('#benchmarks')
  }))
  assert.deepEqual((await p.locator('#home-nav a').allTextContents()).slice(0,4),['Overview','Sarvam','Benchmarks','Method'])
  if(w===390||w===1400){
   if(w===390)await button('Open menu').click()
   await p.locator('#home-nav a[href="#sarvam"]').click()
   await p.waitForURL(/#sarvam$/)
   await p.waitForFunction(()=>{
    const rect=document.querySelector('#sarvam').getBoundingClientRect()
    return rect.top>=document.querySelector('.home-top').getBoundingClientRect().bottom&&rect.top<105
   })
   await p.locator('#home-nav a[href="#sarvam"][aria-current=location]').waitFor({state:'attached'})
  }
  await stage('Clef')
  await sv.locator('.sv-picks button').last().click()
  await p.waitForFunction(()=>[...document.querySelectorAll('.ev-footage video')].every(v=>v.paused&&!v.seeking&&Math.floor(v.currentTime*30)===403))
  await reveal(p,'#sarvam')
  await shot(p,'clef-'+w)
  await stage('Mayura')
  const lang=p.getByLabel('Example language')
  assert.equal(await lang.locator('option').count(),10)
  assert.match(await sv.innerText(),/15 of 43 training clips/)
  await lang.selectOption('ta-IN')
  assert.match(await sv.innerText(),/Order matches/)
  await reveal(p,'#sarvam')
  await shot(p,'mayura-'+w)
  await button('Ep 14').click()
  assert.match(await sv.innerText(),/Order differs/)
  if(w===1400||w===390){
   const download=p.waitForEvent('download')
   await button('Download matches').click()
   const manifest=JSON.parse(readFileSync(await (await download).path(),'utf8'))
   assert.equal(manifest.query.language,'ta-IN')
   assert.equal(manifest.matches.length,15)
   assert.deepEqual(manifest.matches.filter(e=>e.hold).map(e=>e.id),[20,37,50])
   const edit=await sv.getByRole('link',{name:'Edit correction'}).getAttribute('href')
   const review=await open(edit,w,880)
   await review.locator('#correction').waitFor()
   assert.equal(await review.locator('#correction').inputValue(),manifest.query.phrase)
   assert.equal(await review.getByLabel('Training episode').inputValue(),'14')
   await review.close()
  }
  await stage('Samvaad')
  const audio=sv.locator('audio')
  assert.equal(await audio.getAttribute('src'),'/operator/question14.wav')
  await audio.evaluate(a=>{a.muted=true;void a.play()})
  await p.waitForFunction(()=>document.querySelector('#sarvam audio').currentTime>0.1)
  await button('Ep 20').click()
  assert.equal(await audio.getAttribute('src'),'/operator/question20.wav')
  await reveal(p,'#sarvam')
  await shot(p,'voice-'+w)
  await stage('105B')
  await p.locator('.sv-bar a').click()
  await p.waitForURL(/#sarvam-stack$/)
  const tones=await p.locator('#sarvam-stack [data-tone]').evaluateAll(rows=>rows.map(row=>getComputedStyle(row.querySelector('h3')).color))
  assert.equal(new Set(tones).size,7)
  await reveal(p,'#sarvam-stack')
  await shot(p,'colors-'+w)
  await reveal(p,'#sarvam-tools')
  await shot(p,'tools-'+w)
  await reveal(p,'#sarvam')
  if(w===1400||w===390){
   const demo=p.getByRole('link',{name:'Demo · 90s',exact:true})
   if(w===390)await p.getByRole('button',{name:'Open menu'}).click()
   assert.equal(await demo.getAttribute('href'),'/demo')
   if(w===390)await p.getByRole('button',{name:'Close menu'}).click()
   const watch=await open('/demo',w,930)
   assert.equal(await watch.getByRole('link',{name:/Run it yourself/}).getAttribute('href'),'/run')
   await watch.waitForFunction(()=>document.querySelector('video')?.readyState>=1,null,{timeout:35000})
   assert.equal(await watch.locator('video').evaluate(el=>Math.round(el.duration)),90)
   await watch.locator('video').evaluate(el=>{el.muted=true;el.currentTime=42;void el.play()})
   await watch.waitForFunction(()=>document.querySelector('video').currentTime>42.25,null,{timeout:20000})
   await shot(watch,'demo-'+w)
   await watch.close()
  }
  if(w===1400||w===390){
   await button('Switch to global camera').click()
   await button('Switch to wrist camera').click()
   await p.getByLabel('Gripper timeline').press('Home')
   await p.getByText('F000',{exact:false}).first().waitFor()
   await button('Check evidence for return').click()
   await play(19)
   await button('Ep 14').click()
   await play(14)
   await button('Check episode 13').click()
   await play(13)
   await button('Ep 20').click()
   await play(20)
   await p.locator('.ev-voice').click()
   await p.waitForFunction(()=>document.querySelector('dialog[open] video')?.currentTime>0)
   await button('Close video').click()
  }
  await reveal(p,'#aloha')
  await shot(p,'aloha-'+w)
  const tasks=p.locator('.al-tabs button')
  await tasks.nth(1).click()
  assert.match(await p.locator('.al-scores').innerText(),/10 of 15/)
  await p.locator('.al-folds button').nth(3).click()
  assert.match(await p.locator('.al-scores').innerText(),/−?[-0-9.]+%/)
  await tasks.last().click()
  assert.match(await p.locator('.al-scores').innerText(),/15 of 15/)
  if(w===1400){
   const save=p.waitForEvent('download')
   await p.getByRole('link',{name:'Download 45 runs'}).click()
   assert.equal(readFileSync(await (await save).path(),'utf8').trim().split('\n').length,46)
  }
  await reveal(p,'#benchmarks')
  const results=p.locator('.ev-list button')
  assert.equal(await results.count(),8)
  await results.last().click()
  assert.match(await p.locator('.ev-outcome').innerText(),/10 of 10/)
  await reveal(p,'#benchmarks')
  await shot(p,'chart-'+w)
  await results.nth(4).click()
  assert.match(await p.locator('.ev-outcome').innerText(),/2 of 10/)
  await button('Next hold').click()
  assert.equal(await p.getByRole('link',{name:/Inspect episode [0-9]+/}).getAttribute('href'),'/studio?example=37')
  if(w===1400){
   const d=p.waitForEvent('download')
   await button('Download all 80 results').click()
   const csv=readFileSync(await (await d).path(),'utf8').trim().split('\n')
   assert.equal(csv.length,81)
   for(const [i,id] of [19,20,22,23,36,37,49,50].entries()){
    await results.nth(i).click()
    const url=await p.getByRole('link',{name:/Inspect episode [0-9]+/}).getAttribute('href')
    assert.equal(url,'/studio?example='+id)
    const episode=await open(url)
    const selected=episode.getByLabel('Review episode',{exact:true})
    await selected.waitFor()
    assert.equal(await selected.inputValue(),String(id))
    if(id===50)await shot(episode,'studio-50')
    await episode.close()
   }
  }
  console.log('Passed at '+w+'px')
  await p.close()
 }
 assert.deepEqual(problems,[])
}finally{await b.close()}
