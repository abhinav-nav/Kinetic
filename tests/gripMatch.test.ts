import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {unzipSync} from 'fflate'
import {fieldData,type Key} from '../src/field.ts'
import {fromField,decide} from '../src/desk.ts'
import {attach} from '../src/mining.ts'
import {makeFlag} from '../src/labelFlags.ts'
import {compareGrips,priority,segmentKey,sampleFrame} from '../src/gripMatch.ts'
import {exportSplit} from '../src/training.ts'
import {reordered,sparseId} from './robotics/relayout.ts'

const options={semantic:true,trim:false,pending:true,windows:{history:2,horizon:16}}
const confirmed={...options,pending:false}
async function project(key:Key='ur5'){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(bytes.toString()),key)
 await attach(d,new Uint8Array(bytes).buffer,key)
 return fromField(d)
}

test('the closest training trajectory and the only same-task return belong to different grips of the same episode',async()=>{
 const data=await project()
 const {report:r,tracks}=await compareGrips(data,options,false)
 assert.deepEqual([r.training,r.validation,r.missing,r.disagreements],[51,13,0,8])
 assert.equal(r.manifestSha256,createHash('sha256').update(unzipSync(exportSplit(data,options))['manifest.json']).digest('hex'))
 assert(r.draft)
 const best=priority(r.matches)[0]
 assert.equal(best.support,1)
 assert.equal(best.agrees,false)
 const {query,closest,same}=best
 assert.deepEqual([query.episode,query.frame,query.verb,query.color],[16,155,'return','blue'])
 assert.deepEqual([closest!.segment.episode,closest!.segment.order,closest!.segment.verb,closest!.segment.color],[18,0,'place','red'])
 assert.deepEqual([same!.segment.episode,same!.segment.order,same!.segment.frame],[18,1,267])
 assert.equal(closest!.distance.toFixed(6),'0.030836')
 assert.equal(same!.distance.toFixed(6),'0.062701')
 assert.deepEqual([0,16,32].map(i=>sampleFrame(query,i)),[137,197,256])
 assert.deepEqual([0,16,32].map(i=>sampleFrame(same!.segment,i)),[249,293,336])
 assert.equal(tracks.size,64)
 const v=tracks.get(segmentKey(query))!
 assert.equal(v.length,33)
 assert.deepEqual(v[0],data.report.episodes[16].samples[137].state!.slice(0,3))
 assert.deepEqual(v.at(-1),data.report.episodes[16].samples[256].state!.slice(0,3))
 assert.equal(r.matches[0].query.episode,4)
 assert(!JSON.stringify(r).includes('.mp4'))
})

test('only distinct training sources can support validation, independent of action commands or column ordering',async()=>{
 const data=await project()
 const {report:r}=await compareGrips(data,options,false)
 const {p,labels}=reordered('ur5')
 const custom=fieldData(p)
 custom.field.annotations={run:'custom',models:[],labels}
 for(const ep of custom.report.episodes)for(const row of ep.samples)row.action.fill(100)
 const b=await compareGrips(fromField(custom),options,false)
 for(const [n,m] of b.report.matches.entries()){
  const expected=r.matches[n]
  assert.equal(m.query.episode,sparseId(expected.query.episode))
  assert.equal(m.closest!.segment.episode,sparseId(expected.closest!.segment.episode))
  assert.equal(m.closest!.distance,expected.closest!.distance)
  assert.equal(m.same!.distance,expected.same!.distance)
  assert.equal(m.support,expected.support)
 }
})

test('a missing training role remains missing until a supported review and reopens after an earlier evidence dispute',async()=>{
 let data=await project()
 for(const n of [14,16])data=decide({...data,episode:n},'keep',true)
 const first=await compareGrips(data,confirmed,false)
 assert.deepEqual([first.report.validation,first.report.missing,first.report.disagreements],[1,1,1])
 assert.equal(first.report.matches[0].same,null)
 assert.deepEqual(first.pending.filter(s=>s.verb==='return'&&s.color==='blue').map(s=>s.episode),[18])
 data=decide({...data,episode:18},'keep',true)
 const reviewed=await compareGrips(data,confirmed,false)
 assert.equal(reviewed.report.missing,0)
 assert.equal(reviewed.report.matches[0].same!.segment.episode,18)
 const pin=makeFlag(data.field!,17,{reason:'evidence',frame:153,camera:1,suggestion:'',comment:'private annotation'})
 data=decide({...data,episode:17},'flag',false,'all',true,pin)
 const held=await compareGrips(data,confirmed,false)
 assert.equal(held.report.missing,1)
 assert(!held.pending.some(g=>g.episode===18))
 assert(!JSON.stringify(held.report).includes('private annotation'))
})

test('training may be empty, cancelled jobs stop and invalid states fail closed',async()=>{
 const data=decide({...await project(),episode:16},'keep',true)
 const result=await compareGrips(data,confirmed,false)
 assert.equal(result.report.training,0)
 assert.equal(result.report.matches[0].closest,null)
 assert.equal(result.report.matches[0].agrees,null)
 assert.equal(result.report.disagreements,0)
 const controller=new AbortController()
 controller.abort()
 await assert.rejects(compareGrips(data,options,false,controller.signal),{name:'AbortError'})
 await assert.rejects(compareGrips(data,{...options,semantic:false},false),/Enable training labels/)
 data.report.episodes[16].samples[151].state![0]=null
 await assert.rejects(compareGrips(data,confirmed,false),/Missing state/)
})

test('SO-101 comparisons use five measured joints, with no task discrimination on single-task data',async()=>{
 for(const key of ['so101','d1v1'] as const){
  const data=await project(key)
  const {report:r}=await compareGrips(data,options,false)
  assert.deepEqual([r.channels.length,r.training,r.validation,r.disagreements],[5,key==='so101'?40:39,10,0])
  assert.equal(r.groupUnit,'episode')
  assert(r.matches.every(m=>m.same!.distance===m.closest!.distance&&m.agrees))
  const {report:withMedia}=await compareGrips(data,options,true)
  assert.notEqual(r.manifestSha256,withMedia.manifestSha256)
  assert.deepEqual(r.matches,withMedia.matches)
 }
})
