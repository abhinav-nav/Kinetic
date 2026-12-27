import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {unzipSync} from 'fflate'
import {fieldData,type Key} from '../src/field.ts'
import {attach} from '../src/mining.ts'
import {decide,fromField} from '../src/desk.ts'
import {cameraHistory,cameraReport} from '../src/cameraHistory.ts'
import {plan,exportSplit} from '../src/training.ts'
import {checkSplit} from '../src/checkSplit.ts'

const reader=readFileSync('scripts/semantic/read_training.py','utf8')
const forecast=readFileSync('scripts/semantic/forecast.py','utf8')
const opts={semantic:true,trim:false,pending:true,windows:{history:2,horizon:16}}
async function recording(key:Key){
 const raw=readFileSync('public/assets/field-'+key+'.json')
 const data=fieldData(JSON.parse(raw.toString()),key)
 await attach(data,new Uint8Array(raw).buffer,key)
 return fromField(data)
}

test('full histories require unpadded observations and unchanged pixels across every selected camera',async()=>{
 for(const [key,expected] of [['ur5',[16533,0,0]],['so101',[19128,703,0]],['d1v1',[21113,11923,11923]]] as const){
  const d=await recording(key)
  const report=await cameraReport(d,opts,false)
  const {train:a,validation:b}=report
  assert.deepEqual([a.complete+b.complete,a.views.at(-1)!.unchanged!+b.views.at(-1)!.unchanged!,a.unchangedAll!+b.unchangedAll!],expected)
  const split=unzipSync(exportSplit(d,opts,reader,forecast))
  assert.equal(report.manifestSha256,createHash('sha256').update(split['manifest.json']).digest('hex'))
  assert.match(new TextDecoder().decode(split['RGB.md']),/--check-history camera-history.json --allow-draft/)
  const bundled=await cameraReport(d,opts,true)
  assert.notEqual(bundled.manifestSha256,report.manifestSha256)
  assert.deepEqual(bundled.train,a)
 }
})

test('the longest run stays inside the retained cut and a trim never creates extra observed histories',async()=>{
 const d=await recording('so101')
 const report=plan(d,opts)
 for(const item of report.items)if(item.episode!==7){item.split='omit';item.rows=0}
 const item=report.items[7]
 item.first=225;item.endExclusive=228;item.rows=3
 const {train}=cameraHistory(report,['fixed','handeye'],2)
 assert.equal(train.stats.complete,2)
 assert.equal(train.stats.views[1].repeated,1)
 assert.equal(train.stats.views[1].unchanged,0)
 assert.equal(train.example,undefined)
 item.first=224;item.rows=4
 const two=cameraHistory(report,['fixed','handeye'],2).train
 assert.equal(two.stats.views[1].unchanged,1)
 assert.equal(two.stats.unchangedAll,0)
 assert.deepEqual(two.example,{n:7,episode:7,first:224,frame:225,camera:1,view:'handeye',split:'train'})
})

test('counts respond to history length and reviews while retaining the same recording boundaries',async()=>{
 const data=await recording('d1v1'),roles=data.field!.pack.cameras
 const result=plan(data,opts)
 const ex=cameraHistory(result,roles,2).train.example!
 assert.deepEqual([ex.episode,ex.first,ex.frame],[6,312,317])
 for(const [h,count] of [[1,null],[2,9453],[4,2913],[8,0]] as const){
  const {train}=cameraHistory(result,roles,h)
  assert.equal(train.stats.unchangedAll,count)
  assert.equal(train.stats.views[0].repeated,9453)
 }
 const removed=decide({...data,episode:6},'exclude')
 const updated=cameraHistory(plan(removed,opts),roles,2)
 assert.notEqual(updated.train.example?.episode,6)
 assert(updated.train.stats.unchangedAll!<9453)
 assert.equal(updated.validation.stats.unchangedAll,2470)
 assert.throws(()=>cameraHistory(result,roles,0),/observations/)
 await assert.rejects(cameraReport(data,{...opts,pending:false},false),/Include/)
})

test('a script matching the size of the legacy reader is insufficient for ZIP verification',async()=>{
 const d=decide({...await recording('ur5'),episode:16},'keep',true)
 const bytes=exportSplit(d,{...opts,pending:false},reader.slice(0,39000).padEnd(40330,'x').replace(/[^\x00-\x7F]/g,' '),forecast)
 assert.equal(unzipSync(bytes)['read_training.py'].length,40330)
 await assert.rejects(checkSplit(d,new Blob([new Uint8Array(bytes)]),reader,forecast),/differs/)
})
