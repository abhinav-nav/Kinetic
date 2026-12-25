import test from 'node:test'
import assert from 'node:assert/strict'
import {makeSequence,profiles,type Condition} from '../scripts/registration-scenes.ts'
import {auditPixels,type AuditReport} from '../src/forensics.ts'
import {registerBackground,summarizeRegistration} from '../src/registration.ts'
import {validate,makeTake,pack,unpack,acceptedIndex,type Take} from '../src/archive.ts'

async function measure(condition:Condition){
 const {input,read}=await makeSequence(condition)
 const report=await auditPixels({...input,origin:'video'},read)
 return {input,report}
}
for(const condition of Object.keys(profiles) as Condition[]){
 test('saved JPEG alignment · '+condition,async()=>{
  const {report:r}=await measure(condition)
  const m=r.registration
  assert.equal(m.state,profiles[condition])
  assert.equal(r.frames[0].background,null)
  assert.equal(m.comparisons,r.frames.length-1)
  assert(!JSON.stringify(r).includes('data:image/'))
  if(m.state==='shift'){
   assert.equal(r.reference.status,'ready')
   assert.equal(r.replay.status,'ready')
   assert.equal(r.level,'discrepancy')
   assert.equal(r.conflicts,0)
   assert.equal(r.frames[r.focus].sample.t,m.onset)
   assert(m.durationMs>=200)
   assert.match(r.findings[0].reason,/Background shifted/)
  }else if(m.state==='stable'){
   assert(m.measured>=13)
   assert(m.peakPx!==null&&m.peakPx<8)
   assert.equal(r.level,'consistent')
  }else if(m.state==='transient'){
   assert.equal(m.onset,900)
   assert.equal(r.level,'inspect')
   assert.equal(m.durationMs,0)
  }else{
   assert(r.findings.some(f=>f.reason.includes('background matches')))
   assert.notEqual(r.level,'consistent')
  }
  if(condition==='Diagonal translation'){
   assert.deepEqual(r.frames[10].background?.offset,{x:-10,y:8,px:12.8})
   assert.equal(m.onset,700)
  }
  if(condition==='Blank mat'||condition==='Repeated pattern')assert.equal(m.peakPx,null)
 })
}
test('registration survives mutable decoder buffers and ignores RGB labels',async()=>{
 const {read}=await makeSequence('Horizontal translation')
 const image=await read(0)
 const ref=registerBackground(image)
 image.data.set((await read(9)).data)
 for(let i=0;i<image.data.length;i+=4){
  const luma=Math.round(image.data[i]*.3+image.data[i+1]*.59+image.data[i+2]*.11)
  image.data[i]=image.data[i+1]=image.data[i+2]=luma
 }
 const r=ref.measure(image)
 assert.deepEqual(r.offset,{x:12,y:0,px:12})
 assert(r.matches>=r.inliers&&r.inliers>=4)
})
test('the shift gate requires contiguous evidence and never invents a zero for missing observations',()=>{
 const run=(series:[number,number|null][])=>summarizeRegistration(12,series.map(([t,x])=>({
  sample:{t},background:{matches:10,inliers:9,offset:x===null?null:{x,y:0,px:x}}
 })))
 assert.equal(run([[0,0],[100,8],[200,8],[300,8]]).state,'shift')
 assert.equal(run([[0,0],[100,8],[200,null],[300,8]]).state,'transient')
 assert.equal(run([[0,0],[100,8],[500,8],[600,8]]).state,'transient')
 assert.equal(run([[0,0],[100,0],[200,6],[300,0]]).state,'stable')
 assert.equal(run([[0,0],[100,null],[200,null]]).peakPx,null)
 assert.equal(run([[0,0]]).state,'unknown')
 const series:[number,number|null][]=Array.from({length:31},(_,i)=>[i*100,i>=26?null:0])
 assert.equal(run(series).state,'unknown')
})
function proof(r:AuditReport){
 return {version:r.version,level:r.level,conflicts:r.conflicts,drift95:r.drift95,stable:r.stable,total:r.profiles.length,registration:r.registration}
}
test('approval preserves registration evidence and cannot bypass a hold with a note or level change',async()=>{
 const {input,report}=await measure('Fixed mat')
 const task=input.command.task
 const take=makeTake({origin:'video',command:{...input.command,task},frames:input.frames,samples:input.samples})
 const approved:Take={...take,review:'accepted',reviewedAt:new Date().toISOString(),audit:proof(report)}
 const result=await unpack(await pack(approved))
 assert.deepEqual(acceptedIndex([result])[0].audit?.registration,report.registration)
 const shift=proof((await measure('Horizontal translation')).report)
 assert.throws(()=>validate({...approved,note:'override',audit:{...shift,level:'consistent'}}),/Background/)
 const unknown=proof((await measure('Blank mat')).report)
 assert.throws(()=>validate({...approved,audit:unknown}),/verification/)
 assert.doesNotThrow(()=>validate({...approved,note:'Mat corners checked manually.',audit:unknown}))
 const {registration,...legacy}=proof(report)
 const old=await pack({...approved,audit:legacy})
 assert.equal(await pack(await unpack(old)),old)
})
