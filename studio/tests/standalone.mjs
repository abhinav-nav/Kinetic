import {chromium} from 'playwright-core'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync,writeFileSync} from 'node:fs'
import {unzipSync} from 'fflate'
import assert from 'node:assert/strict'
const dir=process.argv[3]||'.runtime'
const browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking']})
try{
 const c=await browser.newContext({offline:true,viewport:{width:1250,height:870}})
 const p=await c.newPage()
 const requests=[]
 p.on('request',r=>{if(r.url().startsWith('http'))requests.push(r.url().slice(0,58))})
 p.on('pageerror',e=>console.error(e.message.slice(0,180)))
 p.on('console',e=>console.log(e.type(),e.text().slice(0,192)))
 await p.goto(pathToFileURL(resolve(process.argv[2])).href)
 for(const holds of [true,false]){
  await p.locator('#holds').setChecked(holds)
  await p.click('#reference')
  await p.waitForFunction(()=>!document.querySelector('#results').hidden||document.querySelector('#log').textContent,{},{timeout:120000})
  assert.equal(await p.locator('#log').innerText(),'')
  const [download]=await Promise.all([p.waitForEvent('download'),p.click('#zip')])
  const zip=unzipSync(readFileSync(await download.path()))
  const m=JSON.parse(Buffer.from(zip['metrics.json']).toString())
  assert.equal(m.counts.frames,20613)
  assert.equal(m.counts.validationFrames,4043)
  assert.equal(m.counts.heldEpisodes,holds?8:0)
  assert.equal(m.counts.validationHeldEpisodes,holds?3:0)
  assert.equal(m.review.liveRequests,0)
  assert.equal(m.review.mode,holds?'saved':'motion-only')
  assert.equal(m.review.appliedHolds.length,holds?8:0)
  assert.equal(m.split.validation.length,10)
  console.log('UR5',m.review.mode,m.models.unfiltered.nmae,m.models.curated.nmae)
  assert.ok(Math.abs(m.models.unfiltered.nmae-.100969)<.001)
  assert.ok(Math.abs(m.models.curated.nmae-(holds?.103619:.102151))<.001)
 }
 await p.click('#demo')
 for(const name of ['example','uploaded','mapped']){
  if(name==='uploaded'){
   await p.setViewportSize({width:390,height:840})
   const rows=[]
   for(let i=0;i<6;i++)for(let j=0;j<150;j++)rows.push(JSON.stringify({episode_index:i,frame_index:j,state:[j/50,i],action:[Math.sin(j/50)+i]}))
   await p.setInputFiles('#picker',{name:'mine.jsonl',mimeType:'application/json',buffer:Buffer.from(rows.join('\n'))})
  }
  if(name==='mapped'){
   const lines=['trial,angle,control_0,frame']
   for(let i=0;i<6;i++)for(let j=0;j<100;j++)lines.push('ep'+i+','+j+','+Math.sin(j/18)+','+j)
   await p.setInputFiles('#picker',{name:'named.csv',mimeType:'text/csv',buffer:Buffer.from(lines.join('\n'))})
   await p.getByLabel('angle',{exact:false}).selectOption('s')
  }
  const t=Date.now()
  await p.click('#run')
  await p.waitForFunction(()=>!document.querySelector('#results').hidden||document.querySelector('#log').textContent,{},{timeout:75000})
  const err=await p.locator('#log').innerText()
  console.log(name,Date.now()-t,'ms',err,(await p.locator('#note').innerText()).slice(0,100))
  assert(!err)
  await p.screenshot({path:dir+'/offline-'+name+'.png',fullPage:true})
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#zip')])
  const bytes=readFileSync(await dl.path())
  const zip=unzipSync(bytes)
  const m=JSON.parse(Buffer.from(zip['metrics.json']).toString())
  assert.equal(m.review,undefined)
  console.log('Frames',m.counts.frames,'NMAE',m.models.curated.nmae)
  assert(m.models.curated.nmae<m.models.baseline.nmae)
  writeFileSync(dir+'/offline-'+name+'.zip',bytes)
 }
 assert.deepEqual(requests,[])
 console.log('No network requests')
}finally{await browser.close()}
