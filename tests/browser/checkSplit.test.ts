import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {temporaryStation} from './station.ts'

test('past ZIP bytes stay verifiable when a linked flag removes the last validation rows',async t=>{
 const {page,base,click}=await temporaryStation(t)
 const download=async(name:string)=>{
  const [f]=await Promise.all([page.waitForEvent('download'),click(name)])
  return readFileSync(await f.path())
 }
 const sha=(v:Buffer)=>createHash('sha256').update(v).digest('hex')
 const panel=page.getByRole('region',{name:'Check previous split'})
 const choose=(buffer:Buffer)=>page.getByLabel('Previous split ZIP').setInputFiles({name:'previous.zip',mimeType:'application/zip',buffer})
 await page.goto(base+'/?station&set=ur5&episode=16&labels')
 await click('Confirm label')
 await click('Prepare split')
 const file=await download('Download split ZIP')
 await click('Check ZIP')
 await choose(file)
 await panel.getByText('Up to date').waitFor()
 await click('Close split')
 await click('Episode 15 Transfer')
 await click('blue · F337')
 await click('Flag label')
 await page.getByRole('combobox',{name:'Reason',exact:true}).selectOption('evidence')
 await click('Save flag')
 const review=await download('Export review')
 await click('Prepare split')
 await click('Check ZIP')
 await panel.getByText('Remove 316 rows').waitFor()
 await panel.getByText(/No rows remain/).waitFor()
 const report=JSON.parse((await download('Download check JSON')).toString())
 assert.equal(report.currentReviewSha256,sha(review))
 assert.equal(report.archive.sha256,sha(file))
 assert.equal(report.before.validation,316)
 assert.equal(report.after.rows,0)
 assert.deepEqual(report.changes.map((c:any)=>c.episode),[16,15])
 await click('Inspect episode 15 holding episode 16')
 await page.waitForFunction(()=>{
  const v=document.querySelector<HTMLVideoElement>('.dk-film')
  return v&&!v.seeking&&v.readyState>=2&&Math.floor(v.currentTime*30)===337
 })
 assert.deepEqual(await download('Export review'),review)
 await click('Edit flag')
 await click('Clear flag')
 await click('Remove and reopen')
 await click('Back to check')
 await panel.getByText('Up to date').waitFor()
 const edited=Buffer.from(file)
 edited[edited.length-1]^=1
 await choose(edited)
 await panel.getByRole('alert').filter({hasText:'differs'}).waitFor()
 assert.equal(await panel.locator('table').count(),0)
 await choose(file)
 await panel.getByText('Up to date').waitFor()
 await click('Close split')
 assert.equal(await page.getByRole('button',{name:'Episode 16 Confirmed'}).count(),1)
})
test('cancelling a split check discards stale worker responses and leaves ZIP export usable',async t=>{
 const {page,base,click}=await temporaryStation(t)
 await page.addInitScript({content:`window.Worker=class{
  constructor(){window.jobs=(window.jobs||0)+1}
  postMessage(){if(window.jobs>1)setTimeout(()=>this.onerror(new Event('error')),10)}
  terminate(){window.stopped=true;setTimeout(()=>this.onmessage({data:{error:'Stale reply'}}),50)}
 }`})
 await page.goto(base+'/?station&set=ur5&episode=16&labels')
 await click('Confirm label')
 await click('Prepare split')
 await click('Check ZIP')
 const choose=()=>page.getByLabel('Previous split ZIP').setInputFiles({name:'split.zip',mimeType:'application/zip',buffer:Buffer.from([1,2,3])})
 await choose()
 await click('Cancel check')
 await page.waitForFunction('window.stopped')
 await choose()
 await page.getByRole('alert').filter({hasText:'Could not check this ZIP'}).waitFor()
 await click('Export ZIP')
 assert(await page.getByRole('button',{name:'Download split ZIP'}).isEnabled())
})
