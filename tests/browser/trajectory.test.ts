import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {temporaryStation} from './station.ts'

// Browser-only fixtures. The decimal and filename are sentinels that must
// remain absent from exported findings and from all network traffic.
const marker='synthetic-private-trajectory'
const axis=0.3141592653
const indices=Array.from({length:12},(_,i)=>i)
const jsonl=[6,17].flatMap(episode=>indices
 .filter(frame=>episode!==17||frame!==4)
 .map(frame=>JSON.stringify({
  episode_index:episode,frame_index:frame,timestamp:frame/10,task_index:2,
  action:[frame/100,axis+frame/200],'observation.state':[frame/200,frame/300]
 }))).join('\n')
const csv=[
 'episode_index,frame_index,timestamp,action.0,action.1,observation.state.0',
 ...indices.map(i=>[205,i,(i+(i>=6?3:0))/20,i/50,axis+i/100,i/200].join(','))
].join('\r\n')

async function localAudit(t:TestContext,mobile=false){
 const {page,base,click}=await temporaryStation(t)
 const unexpected:string[]=[]
 page.context().on('request',request=>{
  const url=new URL(request.url())
  if(request.method()!=='GET'||(url.origin!==base&&url.protocol!=='data:')||
    (url.pathname.startsWith('/api/')&&(url.pathname!=='/api/status'||url.search))||
    url.href.includes(marker)||url.href.includes(String(axis))){
   unexpected.push(request.method()+' '+request.resourceType())
  }
 })
 await page.routeWebSocket('**/*',async socket=>{unexpected.push('websocket');await socket.close()})
 if(mobile)await page.setViewportSize({width:390,height:844})
 await page.goto(base+(mobile?'/?station':'/?station=trajectories'))
 if(mobile)await click('Trajectories')
 await page.getByRole('heading',{name:'Trajectory audit',exact:true}).waitFor()
 const panel=page.locator('.kta')
 await panel.waitFor()
 const episodes=panel.locator('.kta-episode')
 const slider=panel.getByRole('slider',{name:'Inspect frame'})
 const chart=panel.locator('.kta-chart')
 const episode=(index:number)=>episodes.filter({has:page.getByText('Episode '+index,{exact:true})})
 const issue=(name:string)=>panel.locator('.kta-issue').filter({hasText:name}).first()
 async function load(format:'jsonl'|'csv',text:string){
  const [chooser]=await Promise.all([
   page.waitForEvent('filechooser'),
   panel.getByRole('button',{name:/^(Import trajectories|Replace file)$/}).click()
  ])
  await chooser.setFiles({
   name:marker+'.'+format,mimeType:format==='csv'?'text/csv':'application/x-ndjson',buffer:Buffer.from(text)
  })
 }
 async function exported(button:'Export report'|'Export issues'){
  const [download]=await Promise.all([page.waitForEvent('download'),click(button)])
  const filename=download.suggestedFilename()
  assert(filename.endsWith(button==='Export report'?'.json':'.csv'))
  const text=readFileSync(await download.path(),'utf8')
  assert(!filename.includes(marker)&&!text.includes(marker)&&!text.includes(String(axis)),
   'Private source names and raw action samples must stay out of exports')
  return text
 }
 const fits=async()=>{
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
  const box=await chart.boundingBox()
  assert(box&&box.width>0&&box.height>0)
  assert(box.x>=-1&&box.x+box.width<=page.viewportSize()!.width+1)
 }
 const offline=()=>assert.deepEqual(unexpected,[])
 return {page,click,panel,episodes,episode,issue,slider,chart,load,exported,fits,offline}
}

test('local trajectory JSONL uses real frame numbers after a gap and exports findings without samples',async t=>{
 const {page,click,episodes,episode,issue,slider,chart,load,exported,fits,offline}=await localAudit(t)
 await load('jsonl',jsonl)
 await episode(17).waitFor()
 await chart.waitFor()
 assert.equal(await episodes.count(),2)
 const missing=issue('Missing frames')
 await missing.waitFor()
 assert.equal(await slider.getAttribute('max'),'10')
 await slider.press('End')
 assert.equal(await slider.inputValue(),'10')
 assert.match(await slider.getAttribute('aria-valuetext')??'',/Frame 11\b/i)
 await slider.press('ArrowLeft')
 assert.match(await slider.getAttribute('aria-valuetext')??'',/Frame 10\b/i)
 await issue('Timing gap').click()
 assert.match(await slider.getAttribute('aria-valuetext')??'',/Frame 3\b/i)
 await missing.click()
 // The cursor lands on the first real frame after the gap. Stepping back
 // must skip the absent frame instead of fabricating a measurement for it.
 assert.match(await slider.getAttribute('aria-valuetext')??'',/Frame 5\b/i)
 await click('Previous frame')
 assert.match(await slider.getAttribute('aria-valuetext')??'',/Frame 3\b/i)
 await click('Next frame')
 assert.match(await slider.getAttribute('aria-valuetext')??'',/Frame 5\b/i)
 const channel=page.getByLabel('Trace channel')
 await channel.selectOption('state.0')
 assert.match(await chart.getAttribute('aria-label')??'',/state\.0/)
 assert.equal(Number((await slider.getAttribute('aria-valuetext'))?.split(' · ').at(-1)),5/200)
 await chart.click({position:{x:2,y:20}})
 assert.equal(await slider.inputValue(),'0')
 await episode(6).click()
 assert.equal(await slider.getAttribute('max'),'11')
 assert.equal(await missing.count(),0)
 await episode(17).click()
 await missing.waitFor()
 await fits()

 const report=JSON.parse(await exported('Export report'))
 assert.equal(report.version,'kinetic.trajectory.v1')
 assert.equal(report.format,'jsonl')
 assert.equal(report.synthetic,false)
 assert.equal(report.frameCount,23)
 assert.equal(report.episodeCount,2)
 assert.deepEqual(report.episodes.map((e:{episodeIndex:number,status:string})=>[e.episodeIndex,e.status]),
  [[6,'clean'],[17,'hold']])
 assert(report.episodes.every((e:object)=>!Object.hasOwn(e,'samples')))
 const gap=report.issues.find((i:{kind:string})=>i.kind==='missing_frames')
 assert(gap)
 assert.deepEqual([gap.episodeIndex,gap.severity,gap.startFrame,gap.endFrame],[17,'hold',4,4])
 const issues=await exported('Export issues')
 assert.match(issues,/^episode_index,kind,severity,start_frame,end_frame,start_sec,end_sec,axis,message/m)
 assert.match(issues,/^17,missing_frames,hold,4,4,/m)
 offline()
})

test('390 px trajectory review handles demo, CSV clock gap, malformed replacement and reset locally',async t=>{
 const {click,panel,episode,episodes,issue,slider,chart,load,exported,fits,offline}=await localAudit(t,true)
 await click('Try synthetic example')
 await chart.waitFor()
 assert.equal(await episodes.count(),4)
 await fits()
 await click('Inspect 2')
 assert.equal(await episodes.count(),2)
 await click('Hold 1')
 assert.equal(await episodes.count(),1)
 await issue('Missing frames').waitFor()
 await click('Reset')
 assert.equal(await episodes.count(),0)
 await panel.getByLabel('Expected FPS').fill('20')
 await load('csv',csv)
 await episode(205).waitFor()
 await issue('Timing gap').waitFor()
 assert.equal(await episodes.count(),1)
 await slider.press('Home')
 assert.equal(await slider.inputValue(),'0')
 await fits()
 const report=JSON.parse(await exported('Export report'))
 assert.equal(report.format,'csv')
 assert.equal(report.frameCount,12)
 assert.equal(report.episodeCount,1)
 const [summary]=report.episodes
 assert.deepEqual([summary.episodeIndex,summary.fps,summary.cadence],[205,20,'provided'])
 const gap=report.issues.find((i:{kind:string})=>i.kind==='timing_gap')
 assert(gap)
 assert.deepEqual([gap.startFrame,gap.endFrame,gap.startSec,gap.endSec],[5,6,.25,.45])

 await load('jsonl','{"episode_index": 205, "action": [')
 const alert=panel.getByRole('alert')
 await alert.waitFor()
 assert.match(await alert.innerText(),/Invalid JSON/i)
 // An invalid replacement cannot partially overwrite the last valid review.
 assert(await episode(205).isVisible())
 assert(await issue('Timing gap').isVisible())
 await fits()
 await click('Reset')
 assert.equal(await episodes.count(),0)
 assert.equal(await slider.count(),0)
 assert.equal(await chart.count(),0)
 assert.equal(await alert.count(),0)
 assert.equal(await panel.getByRole('button',{name:'Export report'}).count(),0)
 offline()
})
