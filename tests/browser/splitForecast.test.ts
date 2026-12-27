import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {strFromU8,unzipSync} from 'fflate'
import {temporaryStation} from './station.ts'
import {sparseId,writeFixture} from '../robotics/relayout.ts'
import type {Page} from 'playwright-core'

async function at(page:Page,frame:number){
 await page.waitForFunction(n=>{
  const v=document.querySelector<HTMLVideoElement>('.dk-film')
  return v&&v.readyState>=2&&!v.seeking&&Math.floor(v.currentTime*30)===n
 },frame)
 assert.equal(await page.getByLabel('Episode playhead').inputValue(),String(frame))
}

test('a confirmed split can be scored, traced to validation footage and checked against its exact camera ZIP',async t=>{
 const {page,base,click}=await temporaryStation(t)
 const sent:string[]=[]
 page.on('request',r=>{if(r.method()!=='GET')sent.push(r.url())})
 const panel=page.getByRole('region',{name:'Motion forecast'})
 const file=async (name:string)=>{
  const [f]=await Promise.all([page.waitForEvent('download'),click(name)])
  return readFileSync(await f.path())
 }
 await page.goto(base+'/?station&set=ur5&episode=16&labels')
 await click('Confirm label')
 await click('Prepare split')
 await click('Forecast')
 assert.equal(await panel.locator('.sf-result').count(),0)
 await click('Find eligible reviews')
 for(const id of [14,18]){
  await click('Review episode '+id+' for train')
  await click('Confirm label')
  await click('Back to plan')
 }
 await click('View confirmed split')
 await page.getByLabel(/Include 6 camera clips/).check()
 await click('Forecast')
 await click('Run forecast')
 await panel.getByText('Ridge error is 20.2% higher').waitFor()
 assert.equal(await panel.locator('.sf-steps button').count(),3)
 const bytes=await file('Report JSON')
 const result=JSON.parse(bytes.toString()).datasets.local
 assert.deepEqual(result.scores.map((s:{step:number})=>s.step),[1,8,15])
 const zip=unzipSync(await file('Download split ZIP'))
 assert.equal(createHash('sha256').update(zip['manifest.json']).digest('hex'),result.manifestSha256)
 assert.equal(JSON.parse(strFromU8(zip['manifest.json'])).media.files,6)
 await panel.locator('.sf-verify summary').click()
 const verify=async(buffer:Buffer)=>panel.getByLabel('Forecast report').setInputFiles({name:'test.json',mimeType:'application/json',buffer})
 await verify(bytes)
 await panel.getByText('Split and all 3 offsets match the local fit.').waitFor()
 const changed=JSON.parse(bytes.toString())
 changed.datasets.local.scores[0].worst.recorded+=1
 await verify(Buffer.from(JSON.stringify(changed)))
 await panel.getByRole('alert').filter({hasText:/report differs/}).waitFor()
 await click('Inspect forecast in episode 16')
 await at(page,20)
 assert(!page.url().includes('forecast='))
 assert.equal(await page.locator('.fc-case a').count(),0)
 await click('Target F35')
 await at(page,35)
 await click('Input F20')
 await at(page,20)
 await click('Back to forecast')
 await click('+1 frame 33 ms')
 await panel.getByText('Ridge error is 24.1% lower').waitFor()
 await click('Export ZIP')
 await page.getByLabel(/Include 6 camera clips/).uncheck()
 await click('Forecast')
 assert.equal(await panel.locator('.sf-result').count(),0)
 await click('Run forecast')
 await panel.locator('.sf-verify summary').click()
 await verify(bytes)
 await panel.getByRole('alert').filter({hasText:/Different split/}).waitFor()
 await click('Inspect forecast in episode 16')
 await click('Label confirmed · Reopen episode')
 assert.equal(await page.locator('.fc-case').count(),0)
 await click('Back to forecast')
 await panel.getByText(/Both partitions need/).waitFor()
 assert.equal(await panel.locator('.sf-result').count(),0)
 assert.deepEqual(sent,[])
})

test('a private sparse recording uses the actual reversed channels, local cameras and revised window length',async t=>{
 const {page,base,click,root}=await temporaryStation(t)
 const dir=join(root,'private')
 writeFixture(dir,'so101',[0,1,2,3,4],'local').attach()
 await page.setViewportSize({width:390,height:860})
 await page.goto(base+'/?station&set=ur5&labels')
 await page.getByLabel('LeRobot directory').setInputFiles(dir)
 await page.getByText(/5 eligible/).waitFor()
 await click('Prepare split')
 await page.getByLabel(/Include unreviewed/).check()
 await page.locator('.split-windows summary').filter({hasText:/NumPy/}).click()
 await page.getByLabel('State history').selectOption('4')
 await page.getByLabel('Action steps').selectOption('8')
 await click('Forecast')
 await click('Run forecast')
 const panel=page.locator('.sf-panel')
 await panel.getByText('Draft · 5 pending').waitFor()
 const [f]=await Promise.all([page.waitForEvent('download'),click('Report JSON')])
 const r=JSON.parse(readFileSync(await f.path(),'utf8')).datasets.local
 assert.deepEqual([r.repo,r.history,r.horizon,r.draft,r.groupUnit],['local',4,8,true,'episode'])
 assert.deepEqual(r.scores.map((s:{step:number})=>s.step),[1,7])
 const {episode,anchor,target}=r.scores[1].worst
 assert.equal(episode,sparseId(4))
 await click('Inspect forecast in episode '+episode)
 await at(page,anchor)
 assert(await page.locator('.dk-film').evaluate(el=>(el as HTMLVideoElement).src.startsWith('blob:')))
 await page.getByRole('button',{name:'Fixed',pressed:true}).waitFor()
 await click('Target F'+target)
 await at(page,target)
 await click('Back to forecast')
 await panel.getByText(/Draft · 5 pending/).waitFor()
})

test('a stopped worker cannot publish a result and an unavailable worker does not block export',async t=>{
 const {page,base,click}=await temporaryStation(t)
 await page.addInitScript({content:`window.Worker=class{
  constructor(){window.jobs=(window.jobs||0)+1}
  postMessage(){if(window.jobs>1) setTimeout(()=>this.onerror(new Event('error')),10)}
  terminate(){window.stopped=true}
 }`})
 await page.goto(base+'/?station&set=d1v1&labels')
 await click('Prepare split')
 await click('Forecast')
 await page.getByLabel(/Include unreviewed/).check()
 await click('Run forecast')
 await page.waitForFunction('window.jobs === 1')
 await click('Cancel forecast')
 await page.waitForFunction('window.stopped')
 await click('Run forecast')
 await page.getByRole('alert').filter({hasText:/worker could not run/}).waitFor()
 assert.equal(await page.locator('.sf-result').count(),0)
 await click('Export ZIP')
 assert(await page.getByRole('button',{name:'Download draft ZIP'}).isEnabled())
})

test('a private wrist study follows reversed camera roles and sparse IDs and expires after a review',async t=>{
 const {page,click,base,root}=await temporaryStation(t)
 const dir=join(root,'wrist-local')
 writeFixture(dir,'d1v1',[0,1,2,3,4,15,18],'local').attach()
 await page.goto(base+'/?station&set=ur5&labels')
 await page.getByLabel('LeRobot directory').setInputFiles(dir)
 await page.getByText(/7 eligible/).waitFor()
 await click('Prepare split')
 await click('Forecast')
 await page.getByLabel(/Include unreviewed/).check()
 await click('Run forecast')
 await page.locator('.sf-result').waitFor()
 await page.locator('.ws-toggle').click()
 await click('Compare forecasts')
 const [download]=await Promise.all([page.waitForEvent('download'),click('Comparison JSON')])
 const study=JSON.parse(readFileSync(await download.path(),'utf8'))
 assert.deepEqual(study.excludedTrain,[sparseId(15),sparseId(18)])
 assert.deepEqual(study.unchangedValidationBelowMinimum.map((i:{episode:number})=>i.episode),[sparseId(4)])
 assert.deepEqual(study.scores.map((s:{keptGroups:number})=>s.keptGroups),[4,4,4])
 await page.locator('.ws-sources summary').first().click()
 await click('Inspect wrist for episode '+sparseId(15)+' at episode '+sparseId(15)+' frame 201')
 await at(page,201)
 await page.getByRole('button',{name:'Wrist',pressed:true}).waitFor()
 assert(await page.locator('.dk-film').evaluate(el=>(el as HTMLVideoElement).src.startsWith('blob:')))
 await click('Confirm label')
 await page.getByText(/Review changed · rerun the forecast/).waitFor()
 await click('Back to forecast')
 await page.locator('.sf-panel').getByText(/Draft · 6 pending/).waitFor()
 assert.equal(await page.locator('.sf-result,.ws-result').count(),0)
})
