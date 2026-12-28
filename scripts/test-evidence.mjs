// Exercise the shipped site in isolated browser contexts. Never send operator requests.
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
try{
 for(const w of [1400,390,320,820,1024]){
  const p=await open('/',w,w<500?844:960)
  const button=name=>p.getByRole('button',{name,exact:true}).first()
  const play=async id=>p.waitForFunction(id=>{
   const v=document.querySelector('.ev-main')
   return v?.src.endsWith('-'+id+'-1.mp4')&&v.readyState>1&&v.currentTime>0&&!v.paused
  },id)
  await play(20)
  await button('Pause recording').click()
  await shot(p,'home-'+w)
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
  await reveal(p,'.ev-study')
  const results=p.locator('.ev-list button')
  assert.equal(await results.count(),8)
  await results.last().click()
  assert.match(await p.locator('.ev-outcome').innerText(),/10 of 10/)
  await reveal(p,'.ev-study')
  await shot(p,'chart-'+w)
  await results.nth(4).click()
  assert.match(await p.locator('.ev-outcome').innerText(),/2 of 10/)
  await button('Next hold').click()
  assert.equal(await p.locator('.ev-inspect').getAttribute('href'),'/studio?example=37')
  if(w===1400){
   const d=p.waitForEvent('download')
   await button('Download all 80 results').click()
   const csv=readFileSync(await (await d).path(),'utf8').trim().split('\n')
   assert.equal(csv.length,81)
   for(const [i,id] of [19,20,22,23,36,37,49,50].entries()){
    await results.nth(i).click()
    const url=await p.locator('.ev-inspect').getAttribute('href')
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
