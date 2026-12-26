import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {randomUUID} from 'node:crypto'
import {makeSequence} from '../../scripts/registration-scenes.ts'
import {makeTake,pack} from '../../src/archive.ts'
import {temporaryStation} from './station.ts'

test('a signed-in reviewer sees submitted language evidence and cannot approve an instruction conflict',async t=>{
 const {page,base,post,click}=await temporaryStation(t)
 const password=randomUUID()
 const {token}=await post('setup',{name:'Language test',password})
 const {project}=await post('create',{name:'Instruction conflict'},token)
 // Deliberately inconsistent generated data, entirely inside a test station.
 const {input}=await makeSequence('Fixed mat',{object:'red',bin:'blue'},'Settled')
 const take=makeTake({...input,origin:'test',command:{...input.command,
  text:'Green to gold.',source:'Sarvam',evidence:['Green','gold'],
  check:{choice:'supported',probabilities:{supported:.95,contradicted:.04,unclear:.01},ms:100}}})
 const {ids:[id]}=await post('submit',{projectId:project.id,bundle:await pack(take)},token)
 await page.goto(base+'/?station=replay')
 await click('Workspace')
 await page.getByLabel('Member name').fill('Language test')
 await page.getByLabel('Password').fill(password)
 await page.locator('form').getByRole('button',{name:'Sign in'}).click()
 await click('Inspect hidden risk')
 await page.getByRole('heading',{name:'Instruction conflict',exact:true}).waitFor()
 const speech=page.getByRole('region',{name:'Submitted Sarvam instruction'})
 assert.match(await speech.innerText(),/Green to gold/)
 assert.equal(await speech.locator('.kcp-time').count(),0)
 await speech.locator('summary').click()
 assert.match(await speech.innerText(),/0\.950/)
 assert.equal(await page.locator('.kf').getAttribute('data-outcome'),'submitted')
 await click('Claim review')
 assert.equal(await page.getByRole('button',{name:'Approve',exact:true}).count(),0)
 await click('Exclude')
 await page.getByText('Excluded by Language test').waitFor()
 const {item}=await post('open',{id},token)
 assert.equal(item.review,'excluded')
 assert.equal(item.hold,true)
 assert.equal(item.finalFramePass,true)
})

test('a unique alternative explains a wrong bin without changing the submitted task or enabling approval',async t=>{
 const {page,base,click}=await temporaryStation(t,true)
 await page.goto(base+'/?station=replay')
 await page.getByLabel('Replay scenario').selectOption('wrongBin')
 await click('Save to review')
 const fit=page.getByRole('region',{name:'Task comparison'})
 await fit.getByText('Compare all four tasks').click()
 assert.equal(await fit.getAttribute('data-outcome'),'alternative')
 assert.match(await fit.locator('button.kf-match').innerText(),/gold/i)
 await fit.locator('button.kf-match').click()
 await page.getByRole('slider',{name:'Playback',exact:true}).waitFor()
 assert.match(await page.locator('aside.right .taskline').innerText(),/blue/i)
 assert.equal(await page.getByRole('button',{name:'Approve take'}).count(),0)
 await click('Exclude from dataset')
 await page.getByText('Excluded · No note').waitFor()
})

test('validation lab reproduces a correction and the known two-action error on mobile',async t=>{
 const {page,base,click}=await temporaryStation(t,true)
 await page.setViewportSize({width:390,height:844})
 await page.goto(base+'/?station=replay')
 await click('Validation')
 await page.locator('summary').filter({hasText:'Instruction and motion'}).click()
 const table=page.getByRole('table',{name:'Motion matches for selected prompt'})
 const select=page.getByLabel('Replay a saved prompt')
 await select.selectOption({label:'Green नहीं, red को blue में डालो।'})
 assert.equal(await table.locator('[data-kind=submitted]').count(),1)
 assert.equal(await table.locator('[data-kind=none]').count(),4)
 assert.equal(await table.locator('[data-kind=uncertain]').count(),4)
 assert.deepEqual(await page.locator('.pair-readings b').allTextContents(),['Clarify','red → blue','red → blue'])
 await select.selectOption({label:'Put red in blue and then green in gold.'})
 assert.deepEqual(await page.locator('.pair-readings b').allTextContents(),['Clarify','red → blue','Clarify'])
 assert.equal(await table.locator('[data-kind=clarify]').count(),12)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
 assert(await page.locator('.pair-bench .scroll').evaluateAll(rows=>rows.every(r=>r.scrollWidth<=r.clientWidth)))
})
