import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {unzipSync} from 'fflate'
import {temporaryStation} from './station.ts'

test('camera report tracks a real draft from split settings to the repeated sample and back',async t=>{
 const {base,page,click}=await temporaryStation(t)
 await page.setViewportSize({width:360,height:760})
 const download=async(name:string)=>{
  const [file]=await Promise.all([page.waitForEvent('download'),click(name)])
  return readFileSync(await file.path())
 }
 await page.goto(base+'/?station&set=d1v1&episode=1&labels')
 await click('Prepare split')
 const modal=page.getByRole('dialog',{name:'Prepare split'})
 await modal.getByLabel(/Include unreviewed/).check()
 await modal.getByText('Camera history · 11,923 of 21,113 unchanged').click()
 const initial=JSON.parse((await download('Camera report JSON')).toString())
 assert.equal(initial.train.unchangedAll,9453)
 assert.equal(initial.validation.unchangedAll,2470)
 await click('Inspect wrist · Ep 6 · F312–317')
 await page.getByText('wrist · Same image F312–317').waitFor()
 assert.equal(await page.getByLabel('Episode playhead').inputValue(),'317')
 await click('Back to camera history')
 await modal.getByRole('button',{name:'Camera report JSON'}).waitFor()
 assert.deepEqual(JSON.parse((await download('Camera report JSON')).toString()),initial)
 await modal.locator('summary').filter({hasText:/NumPy/}).click()
 await modal.getByLabel('State history').selectOption('4')
 await modal.getByText('Camera history · 3,670 of 21,015 unchanged').waitFor()
 const report=JSON.parse((await download('Camera report JSON')).toString())
 assert.notEqual(report.manifestSha256,initial.manifestSha256)
 const files=unzipSync(await download('Download draft ZIP'))
 assert.equal(report.manifestSha256,createHash('sha256').update(files['manifest.json']).digest('hex'))
 assert.equal(await modal.getByLabel('Frames per history').inputValue(),'4')
 await modal.getByLabel('Frames per history').selectOption('1')
 assert.equal(await modal.getByLabel('State history').inputValue(),'1')
 await modal.getByText('Camera history · Single frames').waitFor()
 assert.equal(JSON.parse((await download('Camera report JSON')).toString()).train.unchangedAll,null)
 assert(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
})
