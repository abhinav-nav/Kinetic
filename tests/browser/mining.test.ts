import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {temporaryStation} from './station.ts'
import {writeFixture,sparseId} from '../robotics/relayout.ts'

test('local evidence jobs respect the origin and consent gates, survive closing the panel and never attach partial results',async t=>{
 const {base,root,page,click}=await temporaryStation(t)
 const post=(action:string,body:unknown,origin=base)=>fetch(base+'/api/mining/'+action,{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify(body)})
 assert.equal((await post('terms',{},'http://localhost:1')).status,403)
 assert.equal((await post('submit',{mode:'live'})).status,400)
 const folder=join(root,'input'),{attach}=writeFixture(folder,'ur5',[15,16],'local')
 const sent:string[]=[]
 let request:any
 page.on('request',r=>{
  if(r.method()==='POST'&&r.url().includes('/api/mining/')){
   sent.push(r.url().split('/').at(-1)!)
   if(r.url().endsWith('/submit'))request=r.postDataJSON()
  }
 })
 await page.goto(base+'/?station=import')
 await page.getByLabel('Prepared LeRobot folder').setInputFiles(folder)
 await page.getByRole('button',{name:'Inspect evidence'}).waitFor()
 assert.equal(sent.length,0)
 await click('Inspect evidence')
 await page.getByText(/configure the station’s Sarvam key/).waitFor()
 await click('Use station cache only')
 await page.getByText(/No saved response for this evidence/).waitFor()
 assert.equal(request.mode,'cached')
 assert.equal(JSON.parse(request.manifest).local.version,'kinetic.local.v1')
 assert.equal(await page.getByRole('button',{name:'Use saved Sarvam predictions'}).count(),0)
 assert.equal(request.images.length,5)
 assert.equal(request.images[2].at.episode,sparseId(16))
 assert.equal(request.images[2].at.frame,155)
 assert.equal(request.images[4].at.frame,0)
 assert.equal(request.images[4].at.camera,1)
 assert.equal(request.images[4].at.role,'after')
 assert(request.images.every((i:any)=>i.jpeg.startsWith('data:image/jpeg;base64,')))
 assert.deepEqual(Object.keys(request).sort(),['id','images','manifest','mode','source'])
 const live={...request,id:crypto.randomUUID(),mode:'live',limit:.15,spend:true}
 assert.equal((await post('submit',live)).status,400)
 assert.equal((await post('submit',{...live,share:true})).status,409)
 assert.equal((await post('status',{id:request.id,source:'0'.repeat(64)})).status,404)
 await click('Close camera evidence')
 await click('Inspect evidence')
 await page.getByText(/No saved response for this evidence/).waitFor()
 await click('Clear job')
 await page.getByText(/configure the station’s Sarvam key/).waitFor()
 assert.equal((await post('status',{id:request.id,source:request.source})).status,404)
 assert.equal(sent.filter(e=>e==='submit').length,1)
 attach()
 const path=join(folder,'kinetic-labels.json')
 const body=JSON.parse(readFileSync(path,'utf8'))
 await page.getByLabel('Label file').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...body,run:'0'.repeat(64)}))})
 await page.getByRole('alert').filter({hasText:'does not match'}).waitFor()
 await page.getByLabel('Label file').setInputFiles(path)
 await page.getByText('2 eligible · 0 confirmed',{exact:true}).waitFor()
 await click('Episode '+sparseId(16)+' Recovery')
 await page.locator('.ml-copy').filter({hasText:'Return the blue cube'}).waitFor()
})

test('the portable server cannot run mining jobs, but local preview and saved predictions still work',async t=>{
 const {base,root,page,click}=await temporaryStation(t,true)
 const r=await fetch(base+'/api/mining/terms',{method:'POST',headers:{'content-type':'application/json',origin:base},body:'{}'})
 assert.equal(r.status,404)
 const folder=join(root,'input')
 writeFixture(folder,'so101',[0])
 await page.goto(base+'/?station')
 await page.getByLabel('LeRobot directory').setInputFiles(folder)
 await click('Inspect evidence')
 await page.getByRole('img',{name:/wrist crop/}).waitFor()
 assert.equal(await page.getByText('Use station cache only').count(),0)
 await click('Use saved Sarvam predictions')
 await page.getByText('1 eligible · 0 confirmed',{exact:true}).waitFor()
})

test('the private station requires both permissions and validates a returned label set before attaching it',async t=>{
 const {base,page,root,click}=await temporaryStation(t)
 const folder=join(root,'input')
 const {attach}=writeFixture(folder,'ur5',[15,16])
 let request:any,submissions=0
 // Simulate a configured provider at the local API boundary. No live calls.
 await page.route('**/api/mining/*',async r=>{
  const action=r.request().url().split('/').at(-1)
  if(action==='terms')return r.fulfill({json:{configured:true,available:2.20}})
  if(action==='submit'){
   submissions++
   request=r.request().postDataJSON()
   attach()
   return r.fulfill({json:{id:request.id,source:request.source,mode:'live',state:'running',phase:'wrist',progress:0,total:8,requests:0,cached:0,estimated:0}})
  }
  if(action==='status')return r.fulfill({json:{
   id:request.id,source:request.source,mode:'live',state:'done',phase:'validation',progress:8,total:8,requests:10,cached:1,estimated:.01,
   sidecar:readFileSync(join(folder,'kinetic-labels.json'),'utf8')
  }})
  return r.abort()
 })
 await page.goto(base+'/?station=import')
 await page.getByLabel('Prepared LeRobot folder').setInputFiles(folder)
 await click('Inspect evidence')
 await page.getByText('Generate new labels with Sarvam').click()
 const submit=page.getByRole('button',{name:'Run with Sarvam'})
 assert(await submit.isDisabled())
 await page.getByLabel(/I can send these/).check()
 assert(await submit.isDisabled())
 const cost=page.getByLabel(/Job estimate limit/)
 await cost.fill('8')
 assert(await page.getByLabel(/I authorize paid calls/).isDisabled())
 await cost.fill('0.20')
 await page.getByLabel(/I authorize paid calls/).check()
 assert.equal(submissions,0)
 await submit.click()
 await click('Review proposals')
 await page.getByText('2 eligible · 0 confirmed',{exact:true}).waitFor()
 assert.equal(submissions,1)
 assert.equal(request.mode,'live')
 assert.equal(request.limit,.20)
 assert(request.spend&&request.share)
 assert(!('key' in request))
 assert.equal(request.images.length,5)
})
