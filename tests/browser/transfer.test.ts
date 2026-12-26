import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import type {BatchReport} from '../../src/batch.ts'
import {temporaryStation} from './station.ts'

test('three local clips require permission, survive a lost response and return as three distinct Team items',async t=>{
 const {page,base,post,click}=await temporaryStation(t)
 const name='Batch test owner',password=randomUUID()
 const {token}=await post('setup',{name,password})
 const {project}=await post('create',{name:'Temporary batch review'},token)
 const list=()=>post('list',{projectId:project.id},token)
 const endpoint=base+'/api/team/transfer'
 const calls:string[]=[]
 let inFlight=0,peak=0
 page.on('request',request=>{
  const path=new URL(request.url()).pathname
  if(path.startsWith('/api/'))calls.push(path)
  if(request.url()===endpoint)peak=Math.max(peak,++inFlight)
 })
 page.on('response',response=>{if(response.url()===endpoint)inFlight--})
 page.on('requestfailed',request=>{if(request.url()===endpoint)inFlight--})
 const transfers=()=>calls.filter(path=>path==='/api/team/transfer').length
 await page.goto(base+'/?station')
 await click('Capture')
 await click('Batch videos')
 await click('Try three synthetic clips')
 const run=page.getByRole('button',{name:'Confirm & run 3 clips',exact:true})
 await run.waitFor()
 const simulated=page.getByLabel('Mark this whole batch as simulated')
 assert(await simulated.isChecked()&&await simulated.isDisabled())
 assert(await run.isDisabled())
 await click('Local rules')
 await click('Check instruction')
 await run.click()
 // Browser playback follows the actual media clock. Each clip is decoded,
 // measured, rechecked from its JPEGs and committed before the next starts.
 const summary=page.locator('.batch-report')
 await summary.waitFor({timeout:120000})
 assert.match(await summary.innerText(),/3 of 3 saved · red → blue/)
 const [download]=await Promise.all([page.waitForEvent('download'),click('Triage report')])
 const batch:BatchReport=JSON.parse(readFileSync(await download.path(),'utf8'))
 assert.equal(batch.commandSource,'Local')
 assert.equal(batch.summary.uploads.saved,0)
 assert.equal(batch.summary.simulations.saved,3)
 assert.deepEqual(batch.rows.map(row=>row.item),[1,2,3])
 assert(batch.rows.every(row=>row.origin==='test'&&row.takeId&&row.samples&&row.audit))
 const takeIds=batch.rows.map(row=>row.takeId!)
 assert.equal(new Set(takeIds).size,3)
 await click('Review this batch')
 await click('Prepare team review')
 await page.getByLabel('Member name').fill(name)
 await page.getByLabel('Password').fill(password)
 await page.locator('form').getByRole('button',{name:'Sign in'}).click()
 await page.setViewportSize({width:390,height:844})
 const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
 const enterBatch=async()=>{
  await click('Submit local take')
  await click('Video batch')
  assert.equal(await page.getByLabel('Local batch').inputValue(),batch.id)
 }
 assert.equal(await page.getByLabel('Local batch').inputValue(),batch.id)
 const states=()=>page.locator('.kbt-row').evaluateAll(rows=>rows.map(row=>row.getAttribute('data-state')))
 const consent=page.getByLabel('I have permission to share the selected takes with this workspace.')
 const share=page.getByRole('button',{name:'Share 3 takes',exact:true})
 await consent.waitFor()
 await fits()
 assert.deepEqual(await states(),['waiting','waiting','waiting'])
 assert(!await consent.isChecked()&&await share.isDisabled())
 await consent.check()
 assert(await share.isEnabled())
 // Changing the selection invalidates consent, including when re-selecting
 // the same clip. Nothing is sent until the explicit Share action.
 const second=page.getByRole('checkbox',{name:/^Clip 2/})
 await second.uncheck()
 assert(!await consent.isChecked())
 assert(await page.getByRole('button',{name:'Share 2 takes',exact:true}).isDisabled())
 await second.check()
 assert(!await consent.isChecked()&&await share.isDisabled())
 assert.equal(transfers(),0)
 assert.equal((await list()).items.length,0)

 // The first real POST commits to the disposable station, but its reply is
 // lost. Only this one response is interrupted. Retrying must reconcile the
 // existing item before it sends the remaining two browser captures.
 let firstStatus=0
 await page.route(endpoint,async route=>{
  const response=await route.fetch({maxRedirects:0,timeout:60000})
  firstStatus=response.status()
  await response.dispose()
  await route.abort('failed')
 },{times:1})
 await consent.check()
 await share.click()
 const waitForSummary=(text:string)=>page.getByText(text,{exact:true}).waitFor({timeout:90000})
 await waitForSummary('0 shared · 0 already present · 1 needs attention')
 assert.equal(firstStatus,200)
 assert.equal(transfers(),1)
 assert.deepEqual(await states(),['failed','waiting','waiting'])
 await fits()
 assert(!await consent.isChecked()&&await share.isDisabled())
 const initial=await list()
 assert.equal(initial.items.length,1)
 const first=initial.items[0]
 assert.equal(first.takeId,takeIds[0])

 await consent.check()
 await share.click()
 await waitForSummary('2 shared · 1 already present · 0 need attention')
 assert.deepEqual(await states(),['present','created','created'])
 await fits()
 assert.equal(transfers(),4)
 assert.equal(peak,1)
 const shared=await list()
 assert.equal(shared.items.length,3)
 assert.equal(shared.events.filter(e=>e.action==='submitted').length,3)
 assert.deepEqual(shared.releases,[])
 assert.equal(shared.items.find(item=>item.takeId===first.takeId)?.id,first.id)
 assert.deepEqual(shared.items.map(item=>item.takeId).sort(),[...takeIds].sort())
 for(const item of shared.items){
  assert(item.simulated&&item.origin==='test'&&item.review==='pending')
  const {take,report}=await post('open',{id:item.id},token)
  const row=batch.rows.find(r=>r.takeId===take.id)
  assert(row)
  assert.equal(take.batch?.id,batch.id)
  assert.equal(take.batch?.item,row.item)
  assert.equal(take.batch?.sha256,row.sha256)
  assert.deepEqual(item.batchRef,{id:batch.id,item:row.item,total:3})
  assert(!JSON.stringify(item).includes(row.sha256!))
  assert.equal(take.command.source,'Local')
  assert.deepEqual(take.command.task,batch.task)
  assert.deepEqual(take.result,row.result)
  assert.equal(report.frames.length,row.samples)
 }

 await page.reload()
 await click('Workspace')
 await enterBatch()
 await page.getByText('All 3 saved takes are in this project.',{exact:true}).waitFor()
 assert.deepEqual(await states(),['known','known','known'])
 await fits()
 assert.equal(await page.getByRole('button',{name:/^Share \d/}).count(),0)
 assert.equal(transfers(),4)
 assert.deepEqual(await list(),shared)
 await click('Open project queue')
 assert.equal(await page.getByLabel('Project batch').inputValue(),batch.id)
 await page.getByText('0 of 3 reviewed in this selection').waitFor()
 await fits()
 await page.locator('.kw-entry').first().click()
 await page.getByText(new RegExp('BATCH '+batch.id.slice(0,7).toUpperCase()+' · CLIP [123] OF 3')).waitFor()
 await click('Queue')
 assert.equal(await page.getByLabel('Project batch').inputValue(),batch.id)
 await page.getByLabel('Project batch').selectOption('')
 assert.equal(await page.getByText('0 of 3 reviewed in this selection').count(),0)
 assert(calls.every(path=>path==='/api/status'||path.startsWith('/api/team/')))
 await click('Sign out')
 await page.getByLabel('Member name').waitFor()
})
