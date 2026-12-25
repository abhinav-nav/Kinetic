import test from 'node:test'
import assert from 'node:assert/strict'
import {createCanvas, loadImage} from '@napi-rs/canvas'
import {auditPixels, colorSupport, jpegSize, stressProfiles, type AuditInput} from '../src/forensics.ts'
import {evaluate, tracker, type Pixels, type Sample} from '../src/engine.ts'
import {draw, type Scene} from '../src/scene.ts'
import type {Task} from '../src/domain.ts'

const task:Task={object:'red',bin:'blue'}
const command={text:'red to blue',task,source:'Local' as const}
function fixture(scene:Scene='clean'){
  const ctx=createCanvas(320,180).getContext('2d')
  const detect=tracker(320,180),samples:Sample[]=[]
  for(let t=0;t<=5000;t+=100){
    draw(ctx as unknown as CanvasRenderingContext2D,scene,t,task)
    samples.push(detect(ctx.getImageData(0,0,320,180),t))
  }
  const take:AuditInput={id:'fixture',scene,origin:'fixture',samples,command,result:evaluate(samples,task,true)}
  return {take,read:(i:number)=>{
    draw(ctx as unknown as CanvasRenderingContext2D,scene,samples[i].t,task)
    return ctx.getImageData(0,0,320,180)
  }}
}
test('regenerates the clean fixture independently and keeps synthetic stills labeled',async()=>{
 const {take,read}=fixture()
 const original=structuredClone(take)
 const r=await auditPixels(take,read)
 assert.equal(r.replay.status,'ready')
 assert.equal(r.level,'consistent')
 assert.equal(r.conflicts,0)
 assert.equal(r.stable,4)
 assert.equal(r.drift95,0)
 assert.ok(r.repeatedMs>=1000)
 assert.deepEqual(take,original)
})
test('a clean stored trace paired with a detour image sequence must be held',async()=>{
 const {take}=fixture()
 const {read}=fixture('detour')
 const r=await auditPixels(take,read)
 assert.equal(r.level,'discrepancy')
 assert.equal(r.reference.status,'ready')
 assert.equal(r.replay.status,'block')
 assert.ok(r.conflicts>3)
 assert.ok(r.findings.some(x=>/decision/.test(x.reason)))
 assert.ok(r.frames[r.focus].sample.t<3400)
 assert.equal(r.frames.find(f=>f.sample.t===3000)?.match.green,'conflict')
})
test('a shifted location matters even when the final decision remains unchanged',async()=>{
 const {take,read}=fixture()
 take.samples[32].red!.x+=.2
 const r=await auditPixels(take,read)
 assert.equal(r.level,'discrepancy')
 assert.equal(r.conflicts,1)
 assert.equal(r.focus,32)
 assert.equal(r.reference.status,r.replay.status)
 assert.equal(r.frames[32].support.red,0)
})
test('identical camera frames flag a possible freeze without declaring corruption',async()=>{
 const {take,read}=fixture()
 take.origin='camera'
 const r=await auditPixels(take,read)
 assert.equal(r.level,'inspect')
 assert.ok(r.findings.some(x=>x.reason.includes('frozen')))
 assert.equal(r.conflicts,0)
})
test('missing measurements and gaps cannot receive a clean report',async()=>{
 const {take,read}=fixture('occluded')
 const r=await auditPixels(take,read)
 assert.equal(r.level,'inspect')
 assert.ok(r.unobserved>0)
 assert.ok(r.abstained>=1)
 const healthy=fixture()
 const keep=healthy.take.samples.map((_,i)=>i).filter(i=>i<18||i>=23)
 const samples=keep.map(i=>healthy.take.samples[i])
 const g=await auditPixels({...healthy.take,samples,result:evaluate(samples,task,true)},i=>healthy.read(keep[i]))
 assert.equal(g.largestGapMs,600)
 assert.ok(g.frames[18].gap)
 assert.ok(g.findings.some(x=>x.reason.includes('gap')))
})
test('phase probes preserve endpoints and expose cadence sensitivity',()=>{
 const {take}=fixture('detour')
 const samples=take.samples.filter((s,i)=>i%2===0)
 const r=stressProfiles(samples,samples,samples,task)
 assert.equal(r[0].result.status,'block')
 assert.equal(r[2].result.status,'review')
 assert.equal(r[3].result.status,'review')
 assert.equal(r[2].count,14)
 assert.equal(r[3].count,14)
})
test('JPEG remeasurement tolerates normal compression without semantic drift',async()=>{
 const canvas=createCanvas(640,360),ctx=canvas.getContext('2d'),reader=createCanvas(640,360).getContext('2d')
 const detect=tracker(640,360),samples:Sample[]=[],frames:string[]=[]
 for(let t=0;t<=4400;t+=100){
  draw(ctx as unknown as CanvasRenderingContext2D,'clean',t,task)
  // Change a corner pixel patch every frame, like a camera with sensor noise.
  ctx.fillStyle='rgb('+Math.round(t/20)+',100,100)';ctx.fillRect(0,0,6,6)
  samples.push(detect(ctx.getImageData(0,0,640,360),t))
  frames.push(canvas.toDataURL('image/jpeg',.68))
 }
 const t:AuditInput={id:'jpeg',origin:'test',samples,command,frames,result:evaluate(samples,task,true)}
 const r=await auditPixels(t,async i=>{
  assert.deepEqual(jpegSize(frames[i]),{width:640,height:360})
  const img=await loadImage(frames[i])
  reader.drawImage(img,0,0)
  return reader.getImageData(0,0,640,360)
 })
 assert.equal(r.replay.status,'ready')
 assert.equal(r.conflicts,0)
 assert.ok((r.drift95??Infinity)<.05)
 assert.ok(!JSON.stringify(r).includes('data:image'))
 assert.ok(!JSON.stringify(r).includes(command.text))
})
test('rejects malformed inputs, varying resolution, cancelled audit and regressing clocks',async()=>{
 assert.throws(()=>jpegSize('data:image/jpeg;base64,AAAB'))
 assert.throws(()=>jpegSize(createCanvas(100,90).toDataURL('image/jpeg',.68)))
 const {take,read}=fixture()
 const small:Pixels={width:1,height:1,data:new Uint8ClampedArray(4)}
 await assert.rejects(auditPixels(take,i=>i===2?small:read(i)),/resolution/)
 const controller=new AbortController()
 controller.abort()
 await assert.rejects(auditPixels(take,read,{signal:controller.signal}),{name:'AbortError'})
 take.samples[2].t=1
 await assert.rejects(auditPixels(take,read),/timestamps/)
})
test('normalized support is independent of the stored box center and hue scale',()=>{
 const all={x:.5,y:.5,w:1,h:1}
 const image:Pixels={width:2,height:1,data:Uint8ClampedArray.from([100,25,15,255,200,50,30,255])}
 assert.equal(colorSupport(image,'red',all),1)
 assert.equal(colorSupport(image,'green',all),0)
})
