import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {strFromU8,unzipSync} from 'fflate'
import {temporaryStation} from './station.ts'

test('review real robot recordings from two cameras and download the checked split without sending data',async t=>{
 const {page,base,click}=await temporaryStation(t,true)
 const posts:string[]=[]
 page.on('request',r=>{if(r.method()!=='GET')posts.push(r.url())})
 await page.goto(base+'/?station')
 const head=page.getByLabel('Episode playhead')
 assert.equal(await head.inputValue(),'20')
 await click('Next sample');await click('Wrist')
 await page.waitForFunction(()=>{
  const v=document.querySelector<HTMLVideoElement>('.dk-film')
  return v?.src.endsWith('field-ur5-0-1.mp4')&&v.readyState>=2&&Math.floor(v.currentTime*30)===21
 })
 await click('Play episode')
 await page.waitForFunction(()=>Number(document.querySelector<HTMLInputElement>('.dk-timeline input')?.value)>25)
 await click('Pause episode')
 await page.getByLabel('Filter episodes').selectOption('paired')
 assert.equal(await page.locator('.dk-episode').count(),38)
 await click(/Episode 13/);await click(/Same run/)
 assert.match(await page.locator('.dk-episode[aria-pressed=true]').innerText(),/14/)
 await click('Prepare split')
 await page.getByText(/put 6 source recordings/).waitFor()
 assert(await page.getByRole('button',{name:'Download split ZIP'}).isDisabled())
 await page.getByLabel(/Include unreviewed/).check()
 const [file]=await Promise.all([page.waitForEvent('download'),click('Download draft ZIP')])
 const zip=unzipSync(readFileSync(await file.path()))
 const meta=JSON.parse(strFromU8(zip['manifest.json']))
 assert.equal(meta.rows,20613);assert.equal(meta.draft,true)
 await click('Close split')
 await page.getByLabel('Dataset',{exact:true}).selectOption('so101')
 await click(/repeated frames/)
 await page.getByText(/Repeat at F/).waitFor()
 assert.equal(await page.getByRole('button',{name:'Wrist'}).getAttribute('aria-pressed'),'true')
 await click('Keep')
 const [dl]=await Promise.all([page.waitForEvent('download'),click('Export review')])
 await page.reload()
 await page.getByLabel('Station input').setInputFiles({name:dl.suggestedFilename(),mimeType:'application/json',buffer:readFileSync(await dl.path())})
 await page.getByText('1 / 50 reviewed',{exact:true}).waitFor()
 assert.deepEqual(posts,[])
})
