import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fieldData,importFolder,type Key,type Pack} from '../src/field.ts'
import {attach} from '../src/mining.ts'
import {profile} from '../src/evidence.ts'
import {gripTiming,isBefore,measureTravel,timingJSON,verifyTiming} from '../src/gripTiming.ts'
import {reordered,sparseId} from './robotics/relayout.ts'
import {command} from '../src/desk.ts'
const hash=(bytes:string|Uint8Array)=>createHash('sha256').update(bytes).digest('hex')

async function loaded(key:Key){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(bytes.toString()),key)
 await attach(d,new Uint8Array(bytes).buffer,key)
 return d
}

test('travel uses a robust local range and requires three sustained readings',()=>{
 const window={close:6,open:16,wrist:8}
 const signal=[1,1,1,1,1,1, .1,.8,.6,.4,.4,.3,.1,0,0,0,1]
 const [reading]=measureTravel(signal,[window])
 assert.equal(reading.half,9)
 assert.equal(reading.late,13)
 assert.equal(reading.range?.fraction,.4)
 assert.equal(reading.range?.baseline,3)
 assert.equal(reading.reason,null)
 // A continuous gripper may already be moving at the command valley.
 const [early]=measureTravel([1,1,1,.4,.3,.2,0,0,0,0,0,1],[{close:6,open:11,wrist:8}])
 assert.equal(early.half,3)
 assert.equal(early.late,6)
})

test('flat, partial, brief, intermittent and closely spaced traces cannot invent a crossing',()=>{
 const input=[1,1,1,1,1,0,0,0,0,0,0,0,0,0,0,1]
 const event={close:5,open:15,wrist:8}
 const reason=(s:(number|null)[],e=event)=>measureTravel(s,[e])[0].reason
 assert.equal(reason(input.map(()=>.5)),'shallow')
 assert.equal(reason(input.map((v,i)=>i===9?null:v)),'missing')
 assert.equal(reason(input.map((v,i)=>i===3?NaN:v)),'missing')
 assert.equal(reason(input.slice(0,15)),'missing')
 assert.equal(reason(input,{...event,close:2}),'baseline')
 assert.equal(reason(input,{...event,wrist:5,open:6}),'brief')
 assert.equal(reason(input.map((v,i)=>i%2?1:v)),'unstable')
 assert.equal(measureTravel(input,[{close:3,open:4,wrist:3},event])[1].reason,'baseline')
 const stop=[1,1,1,1,1,...Array(45).fill(1),...Array(10).fill(.05),1]
 assert.equal(reason(stop,{...event,open:60}),'shallow')
})

test('all 178 recorded intervals retain their real frame and model identity, including limited signals',async()=>{
 for(const [key,expected] of [
  ['ur5',[78,77,65,1]],['so101',[50,50,0,0]],['d1v1',[50,48,0,2]]
 ] as const){
  const d=await loaded(key)
  const original=JSON.stringify(d.field.annotations)
  const audit=gripTiming(d)!
  assert.deepEqual(Object.values(audit.summary),expected)
  const text=await timingJSON(d),file=JSON.parse(text)
  assert.equal(file.source.manifestSha256,hash(readFileSync('public/assets/field-'+key+'.json')))
  assert.equal(file.source.csvSha256,hash(d.field.pack.csv))
  assert.equal(file.source.run,d.field.annotations!.run)
  for(const row of audit.rows){
   const l=d.field.annotations!.labels.find(r=>r.episode===row.episode)!.events[row.order]
   const clip=d.field.pack.episodes.find(c=>c.id===row.episode)!.cameras[audit.wrist]
   assert.deepEqual([row.wrist,row.close,row.open,row.image.clef?.id],[l.frame,l.close,l.open,l.model.id])
   assert.equal(row.image.sourceFrame,clip.first+l.frame)
   assert.equal(row.image.clipSha256,clip.sha256)
   if(row.travel.reason){assert(!isBefore(row));continue}
   assert(row.travel.half!<=row.travel.late!&&row.travel.late!+2<row.open)
  }
  assert.equal(JSON.stringify(d.field.annotations),original)
  assert(await verifyTiming(d,new Blob([text])))
  file.rows[0].wrist++
  assert(!await verifyTiming(d,new Blob([JSON.stringify(file,null,2)+'\n'])))
  if(key==='ur5'){
   const grip=audit.rows.find(r=>r.episode===16)!
   assert.deepEqual([grip.close,grip.wrist,grip.travel.half,grip.travel.late,grip.open],[137,155,157,170,257])
   assert.equal(grip.travel.range?.atImage,.719)
   assert(Math.abs(grip.travel.range!.fraction-.4126284875)<1e-9)
   assert.equal(audit.rows.find(r=>r.episode===22)!.travel.reason,'brief')
  }
  if(key==='d1v1')assert.deepEqual(audit.rows.filter(r=>r.travel.reason).map(r=>r.episode),[9,43])
 }
})

test('unseen task and reordered channels allow measurement without any inference or saved-label shortcut',async()=>{
 const {p}=reordered('ur5',[16])
 p.episodes[0].task='Inspect an assembly fixture'
 const folder=async(p:Pack)=>importFolder([new File([JSON.stringify(p)],'field-arm.json'),
  ...p.episodes[0].cameras.map(c=>new File([readFileSync('public/assets/'+c.file)],c.file))])
 const d=await folder(p)
 assert.throws(()=>profile(d),/Unsupported task/)
 assert(d.field.inspection&&'reason' in d.field.inspection)
 const a=gripTiming(d)!
 assert.equal(a.wrist,0)
 assert.equal(a.gripperAction,0)
 assert.equal(a.gripperState,10)
 assert.equal(command(d.report.episodes[0],155,a.gripperState),0)
 assert.equal(a.rows[0].episode,sparseId(16))
 assert.equal(a.rows[0].travel.half,157)
 assert.equal(a.rows[0].image.clef,null)
 assert.equal(JSON.parse(await timingJSON(d)).source.run,null)
 assert(!JSON.stringify(a).includes(p.episodes[0].task))
 d.report.episodes[0].status='hold'
 assert.equal(gripTiming(d),undefined)
})

test('incompatible layouts, missing channels and stale wrist labels cannot create a timing report',async()=>{
 const d=await loaded('ur5')
 d.field.pack.fps=20
 assert.equal(gripTiming(d),undefined)
 d.field.pack.fps=30
 d.field.pack.actions[6]='unknown joint'
 assert.equal(gripTiming(d),undefined)
 d.field.pack.actions[6]='gripper'
 d.field.annotations=structuredClone(d.field.annotations)
 d.field.annotations!.labels[16].events[0].frame++
 assert.equal(gripTiming(d),undefined)
 await assert.rejects(timingJSON(d),/compatible/)
})
