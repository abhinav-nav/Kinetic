import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import type {Page} from 'playwright-core'
import {temporaryStation} from './station.ts'
import {writeFixture,sparseId} from '../robotics/relayout.ts'

async function stills(page:Page,frames:number[]){
 await page.waitForFunction(values=>{
  const clips=[...document.querySelectorAll<HTMLVideoElement>('.gt-still video')]
  return clips.length===3&&clips.every((v,i)=>v.dataset.ready==='true'&&v.readyState>=2&&Math.floor(v.currentTime*30)===values[i])
 },frames,{timeout:25000})
}
async function at(page:Page,n:number){
 await page.waitForFunction(f=>{
  const v=document.querySelector<HTMLVideoElement>('.dk-film')
  return v&&v.readyState>=2&&!v.seeking&&Math.floor(v.currentTime*30)===f
 },n)
 assert.equal(await page.getByLabel('Episode playhead').inputValue(),String(n))
}

test('a reviewer scrubs recorded wrist frames, verifies the timing report and opens a brief interval without altering decisions',async t=>{
 const {page,base,click}=await temporaryStation(t)
 const posts:string[]=[]
 page.on('request',r=>{if(r.method()!=='GET')posts.push(r.url())})
 await page.goto(base+'/?station&set=ur5&episode=16&labels')
 await click('Play episode')
 await click('Grip timing')
 const panel=page.getByRole('dialog',{name:'Grip timing'})
 await panel.getByText('41%',{exact:true}).waitFor()
 await stills(page,[137,155,170])
 assert.equal(await panel.locator('.gt-region').count(),1)
 const box=await panel.locator('.gt-region rect').evaluate(el=>({
  x:Number(el.getAttribute('x')),y:Number(el.getAttribute('y')),w:Number(el.getAttribute('width')),h:Number(el.getAttribute('height')),
  vw:el.closest('svg')!.viewBox.baseVal.width,vh:el.closest('svg')!.viewBox.baseVal.height
 }))
 assert.deepEqual([box.x,box.y,box.w,box.h],[.11*box.vw,.3*box.vh,.78*box.vw,.7*box.vh])
 await panel.getByLabel('Show Clef crop').uncheck()
 assert.equal(await panel.locator('.gt-region').count(),0)
 const scrub=panel.getByLabel('Compare wrist frame')
 await scrub.press('ArrowRight')
 await stills(page,[137,155,171])
 await click('50% · F157')
 await stills(page,[137,155,157])
 const [file]=await Promise.all([page.waitForEvent('download'),click('Timing JSON')])
 const source=readFileSync(await file.path())
 const report=JSON.parse(source.toString())
 assert.equal(report.rows.length,78)
 assert.equal(report.summary.measured,77)
 const check=panel.getByLabel('Timing report')
 await check.setInputFiles(await file.path())
 await panel.getByText('Exact match for all 78 intervals.').waitFor()
 const changed=Buffer.from(source.toString().replace('"late": 170','"late": 171'))
 assert.notDeepEqual(source,changed)
 await check.setInputFiles({name:'changed.json',mimeType:'application/json',buffer:changed})
 await panel.getByRole('alert').filter({hasText:/Report differs/}).waitFor()
 await click('Open 50% travel F157 in review')
 await at(page,157)
 assert.equal(await page.getByLabel('Axis',{exact:true}).inputValue(),'12')
 await click('Grip timing')
 await panel.getByLabel('Filter grips').selectOption('limited')
 await panel.getByText(/fewer than five samples/).waitFor()
 await stills(page,[135,135,136])
 assert.equal(await panel.getByRole('button',{name:/^90% ·/}).count(),0)
 await click('Open Clef frame F135 in review')
 await at(page,135)
 await page.getByText(/Episode 22/).first().waitFor()
 assert.match(page.url(),/episode=22/)
 await page.getByText('0 / 53 reviewed',{exact:true}).waitFor()
 assert.deepEqual(posts,[])
})

test('a camera checksum mismatch never displays a timing comparison as verified',async t=>{
 const {page,base,click}=await temporaryStation(t)
 await page.goto(base+'/?station&set=ur5&episode=16&labels')
 await at(page,155)
 await page.route('**/field-ur5-16-1.mp4',r=>r.fulfill({body:readFileSync('public/assets/field-ur5-16-0.mp4'),contentType:'video/mp4'}))
 await click('Grip timing')
 await page.getByRole('alert').filter({hasText:/clip could not be verified/}).waitFor()
 assert.equal(await page.locator('.gt-still video').count(),0)
 assert(await page.getByRole('button',{name:'Open Clef frame F155 in review'}).isDisabled())
 await page.keyboard.press('Escape')
 await page.getByRole('dialog',{name:'Grip timing'}).waitFor({state:'hidden'})
})

test('a private unknown task with sparse episode IDs keeps timing and camera navigation while inference remains unavailable',async t=>{
 const {page,base,root,click}=await temporaryStation(t)
 const dir=join(root,'raw')
 const {p}=writeFixture(dir,'ur5',[15,16])
 for(const ep of p.episodes)ep.task='Inspect a part on the assembly line.'
 writeFileSync(join(dir,'field-reindexed.json'),JSON.stringify(p))
 await page.goto(base+'/?station=import')
 await page.getByLabel('Prepared LeRobot folder').setInputFiles(dir)
 await page.getByText(/Why are training labels unavailable/).waitFor()
 assert.equal(await page.getByRole('button',{name:'Inspect evidence'}).count(),0)
 await click('Grip timing')
 const panel=page.getByRole('dialog',{name:'Grip timing'})
 await panel.getByLabel('Grip interval').selectOption({label:'Episode '+sparseId(16)+' · Grip 1'})
 await stills(page,[137,155,170])
 assert.doesNotMatch(await panel.innerText(),/Clef frame/)
 await click('Open 90% travel F170 in review')
 await at(page,170)
 assert.equal(await page.getByLabel('Axis',{exact:true}).inputValue(),'10')
 assert(await page.getByRole('button',{name:'Wrist',exact:true,pressed:true}).isVisible())
})
