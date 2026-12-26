import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {temporaryStation} from './station.ts'

for(const portable of [false,true]){
 test((portable?'portable':'full')+' sample inspects, claims and decides three transfers without any permanent project',async t=>{
  const {page,base,root,click}=await temporaryStation(t,portable)
  const calls:string[]=[]
  page.on('request',req=>{
   const path=new URL(req.url()).pathname
   if(path.startsWith('/api/'))calls.push(path)
  })
  await page.setViewportSize(portable?{width:390,height:844}:{width:1360,height:900})
  await page.goto(base+'/?sample')
  const progress=async(n:number)=>{
   await page.getByText(n+' of 3 reviewed',{exact:true}).waitFor()
   await page.locator('.ks-queue').waitFor()
  }
  await progress(0)
  assert.equal(page.url(),base+'/?sample')
  assert.equal(await page.locator('.ks-case').count(),3)
  assert.equal(await page.getByRole('navigation').count(),0)
  assert.equal(await page.locator('input[type=password],input[type=file],video,a[download]').count(),0)
  assert.equal(await page.locator('.sample-source').innerText().then(s=>s.startsWith('Offline reviewer')),portable)
  assert.deepEqual(await page.evaluate(async()=>await indexedDB.databases()),[])
  const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
  await fits()
  for(const [index,decision] of ['Exclude','Exclude','Approve'].entries()){
   await click('Inspect next take')
   const slider=page.getByRole('slider',{name:'Review motion'})
   await slider.waitFor()
   if(index===1){
    await page.getByText('Placement at 4.00s',{exact:true}).waitFor()
    await page.getByText('Hold at 4.60s',{exact:true}).waitFor()
    assert.equal(await page.getByText('Ready for review',{exact:true}).count(),0)
   }
   const preview=Number(await slider.inputValue())
   if(index===2)await page.getByRole('button',{name:'Settling begins · 3.50s'}).waitFor()
   const speech=page.getByRole('region',{name:'Saved Sarvam example'})
   await speech.getByRole('button',{name:/^neele ·/}).click()
   assert.match(await speech.locator('output').innerText(),/1\.036–1\.375 s/)
   assert.equal(Number(await slider.inputValue()),preview,'speech and motion clocks are distinct')
   const fit=page.getByRole('region',{name:'Task comparison'})
   assert.equal(await fit.getAttribute('data-outcome'),index===2?'submitted':'none')
   await fit.getByText('Compare all four tasks').click()
   assert.equal(await fit.locator('button').count(),4)
   assert.equal(await fit.locator('button.kf-match').count(),index===2?1:0)
   await fits()
   await fit.locator('button').first().click()
   assert.equal(Number(await slider.inputValue()),[2400,4600,4000][index])
   assert(await slider.evaluate(s=>s===document.activeElement))
   if(index<2){
    assert.equal(await page.locator('.split-evidence canvas').count(),2)
    await click('Single view')
    await click('Compare ending')
   }
   await click('Final frame')
   assert.equal(await slider.inputValue(),await slider.getAttribute('max'))
   if(index<2){
    await click(/^Incident/)
    assert(Number(await slider.inputValue())<preview&&preview<Number(await slider.getAttribute('max')))
    await click('Loop at ½×')
    await click('Stop loop')
   }
   await click('Claim review')
   await page.getByText('Claimed by you',{exact:true}).waitFor()
   assert.equal(await page.locator('textarea,a[download]').count(),0)
   assert.equal(await page.getByRole('button',{name:'Approve',exact:true}).count(),index<2?0:1)
   await fits()
   await click(decision)
   await progress(index+1)
   if(index===0){
    await page.reload()
    await progress(1)
   }
  }
  await page.getByText('Review complete',{exact:true}).waitFor()
  await page.getByText('1 accepted · 2 excluded',{exact:true}).waitFor()
  await fits()
  await click('Reset sample')
  await click('Confirm reset')
  await progress(0)
  await click('Exit sample')
  await page.getByText('Sample closed',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('kinetic-sample-session-v1')),null)
  assert.equal(calls.filter(x=>x.endsWith('/start')).length,1)
  assert.equal(calls.filter(x=>x.endsWith('/decide')).length,3)
  assert(calls.every(x=>x.startsWith('/api/team/sample/')))
  assert(!existsSync(resolve(root,'.runtime/team')))
  await page.getByRole('link',{name:'Return to Kinetic'}).click()
  await page.getByRole('link',{name:'Try a sample review'}).waitFor()
  if(!portable){
   await page.getByRole('link',{name:'Open station',exact:true}).first().click()
   await click('Workspace')
  }
  await page.getByRole('link',{name:'Try a sample review'}).click()
  await progress(0)
  await click('Exit sample')
  await page.getByText('Sample closed',{exact:true}).waitFor()
  assert(!existsSync(resolve(root,'.runtime/team')))
 })
}
