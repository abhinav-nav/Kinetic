import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {fieldData,type Key} from '../src/field.ts'
import {fromField,queue,reviewFile} from '../src/desk.ts'
import {attach} from '../src/mining.ts'
import {gripTiming} from '../src/gripTiming.ts'
import {repeatedGrips,repeatEvidence,repeatJSON,repeatSpan,verifyRepeats} from '../src/imageRepeats.ts'
import {repeatPin} from '../src/reviewQueue.ts'
import {reordered,sparseId} from './robotics/relayout.ts'

async function reference(key:Key){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const data=fieldData(JSON.parse(bytes.toString()),key)
 await attach(data,new Uint8Array(bytes).buffer,key)
 return data
}

test('the trigger and queue cover exactly the 31 repeated model images and leave original decisions untouched',async()=>{
 for(const [key,count] of [['ur5',0],['so101',2],['d1v1',29]] as const){
  const data=await reference(key),audit=gripTiming(data)!
  const d=fromField(data),before=reviewFile(d)
  const selected=queue(d,'repeats',true)
  assert.deepEqual(queue(d,'repeats',false),[])
  assert.equal(selected.length,count)
  const grips=[...repeatedGrips(data,audit)]
  assert.equal(grips.length,count)
  assert.deepEqual(selected.map(r=>r.v.episodeIndex),grips.map(g=>g.episode))
  for(const [i,item] of grips.entries()){
   assert.deepEqual(repeatPin(d,selected[i].n),{camera:audit.wrist,frame:item.wrist})
   const info=repeatEvidence(data,audit,item)
   assert.equal(info.sample.sourceFrame,item.image.sourceFrame)
   assert.equal(info.clef?.id,item.image.clef?.id)
   assert(info.first.frame<item.wrist&&info.last.frame>=item.wrist)
   assert.equal(info.next?.frame,info.last.frame+1)
  }
  assert.deepEqual(reviewFile(d),before)
 }
})

test('D1V1 records the full interval and separates changes across all channels from gripper values',async()=>{
 const data=await reference('d1v1'),audit=gripTiming(data)!
 const item=audit.rows.find(r=>r.episode===1)!
 const info=repeatEvidence(data,audit,item)
 assert.deepEqual([info.first.frame,info.sample.frame,info.last.frame,info.next?.frame],[142,144,145,146])
 assert.equal(info.sample.sourceFrame,540)
 assert.deepEqual([info.actionChanges,info.stateChanges],[3,2])
 const lift=info.channels.find(c=>c.name==='shoulder_lift.pos')!
 assert.equal(lift.action?.count,3)
 assert.equal(lift.state?.count,2)
 assert.equal(lift.state?.peak?.frame,145)
 assert.equal(lift.action?.peak?.frame,145)
 assert(lift.state!.peak!.delta<0)
 const shuffled=fieldData(reordered('d1v1',[1]).p),again=gripTiming(shuffled)!
 const moved=repeatEvidence(shuffled,again,again.rows[0]).channels.find(c=>c.name===lift.name)!
 assert.deepEqual([moved.axis,moved.state!.index,moved.action!.index],[5,5,4])
 assert.deepEqual(moved.action!.peak,lift.action!.peak)
 assert.deepEqual(moved.state!.peak,lift.state!.peak)
 assert.equal(info.first.state,info.last.state)
 assert.notEqual(info.first.action,info.last.action)
 assert.equal(info.other,null)
 assert.throws(()=>repeatEvidence(data,audit,audit.rows[0]),/repeated wrist/)
 assert.throws(()=>repeatEvidence(data,audit,{...item,image:{...item.image,sourceFrame:1}}),/reopen/i)
})

test('matching source samples stay inside the episode, including a run with no next image',()=>{
 const cam={original:'camera',file:'example',sha256:'',first:478,repeats:[1,2,4,5,6]}
 assert.deepEqual(repeatSpan(cam,1,7),{first:0,last:2,next:3})
 assert.equal(repeatSpan(cam,3,7),undefined)
 assert.deepEqual(repeatSpan(cam,5,7),{first:3,last:6,next:null})
 assert.deepEqual(repeatSpan(cam,6,7),{first:3,last:6,next:null})
})

test('reordered unlabeled cameras use physical roles without claiming inference',async()=>{
 const {p}=reordered('so101',[7])
 const d=fieldData(p)
 const audit=gripTiming(d)!
 const item=audit.rows[0],info=repeatEvidence(d,audit,item)
 assert.equal(info.episode,sparseId(7))
 assert.deepEqual([info.camera,info.other?.camera,info.other?.view,info.other?.repeats],[0,1,'fixed',false])
 assert.deepEqual([info.sample.frame,info.sample.sourceFrame],[225,3291])
 assert.equal(info.clef,null)
 assert.equal(JSON.parse(await repeatJSON(d)).source.run,null)
 assert.equal(repeatPin(fromField(d),0),undefined)
})

test('repeat report verifies only against the same inputs and includes no paths, tasks, footage or review notes',async()=>{
 const d=await reference('so101')
 const report=await repeatJSON(d),m=JSON.parse(report),file=new Blob([report])
 assert.equal(m.version,'kinetic.wrist-repeats.v1')
 assert.deepEqual(m.results.map((r:any)=>r.episode),[7,19])
 assert.equal(m.source.run,d.field.annotations?.run)
 assert.doesNotMatch(report,/\.mp4|\/Users|cube|Place |observation\.images|\.csv/)
 assert(await verifyRepeats(d,file))
 assert(!await verifyRepeats(d,new Blob([report.replace('3291','3201')])))
 assert(!await verifyRepeats(await reference('d1v1'),file))
 d.field.pack.episodes[7].cameras[1].repeats=[]
 assert(!await verifyRepeats(d,file))
})
