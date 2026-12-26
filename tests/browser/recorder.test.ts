import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {temporaryStation} from './station.ts'

test('portable recorder maps the simulated episode and clears its result after a dropped frame',async t=>{
 const {page,base,click}=await temporaryStation(t,true)
 await page.goto(base+'/?station')
 await click('Recorder')
 await click('Example')
 await click('Align episode')
 await page.getByRole('button',{name:'Jump to incident'}).waitFor()
 assert.match(await page.locator('.recorder .report').innerText(),/61 \/ 61/)
 const slider=page.getByLabel('Mapped sample')
 const decision=Number(await slider.inputValue())
 await click('Jump to incident')
 assert(Number(await slider.inputValue())<decision)
 await page.getByLabel('Simulate a dropped recorder frame inside the incident').check()
 assert.equal(await page.locator('.recorder .report').count(),0)
 await click('Align episode')
 await page.getByText('Alignment held',{exact:true}).waitFor()
 assert.equal(await page.getByRole('button',{name:'Download sidecar'}).count(),0)
})
