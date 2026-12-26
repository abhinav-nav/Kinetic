import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,readdirSync} from 'node:fs'
import {strFromU8,unzipSync} from 'fflate'
import {fieldData,fieldStats} from '../src/field.ts'
import {command,decide,fromField,restoreReview,reviewFile} from '../src/desk.ts'
import {cycles,type Cycle} from '../src/cycles.ts'
import type {TrajectoryEpisode} from '../src/trajectoryAudit.ts'
import {planMining} from '../src/evidence.ts'
import {validate,importLabels} from '../src/sidecar.ts'
import {exportSplit} from '../src/training.ts'
import {checkFolder,prepareFolder} from '../scripts/semantic/folder.ts'
import {sparseId,reordered,writeFixture} from './robotics/relayout.ts'

test('all three real datasets rejoin by source ID, video role and independently ordered action/state names',()=>{
 for(const key of ['ur5','so101','d1v1'] as const){
  const {p,labels}=reordered(key)
  const data=fieldData(p)
  const {summary,layout}=planMining(data)
  assert.equal(summary.gripperAction,0)
  assert.equal(summary.gripperState,p.states.length-3)
  assert.equal(layout.wrist,0)
  assert.equal(layout.external,key==='d1v1'?0:1)
  assert.equal(summary.pairedCuts,key==='ur5'?19:0)
  assert.equal(summary.wristCrops,key==='ur5'?78:50)
  validate(data,labels)
  validate(data,labels) // Aligning the same recording twice must not duplicate wrap events.
  const stats=fieldStats(data)
  assert.deepEqual([stats.measured,stats.commanded],key==='ur5'?[42,57]:[0,0])
  for(const ep of data.report.episodes){
   assert.equal(command(ep,0,summary.gripperState),ep.samples[0].action[0])
   for(const issue of ep.issues.filter(x=>x.kind==='rotation_wrap')){
    const names=issue.source==='action'?p.actions:p.states
    assert.match(names[issue.axis!],/^(robot|target)_r[xyz]$/)
   }
  }
 }
})
test('offline checks validate every camera, and sparse paired episodes survive confirmation, restore and export',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'kinetic-layout-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const {p,attach}=writeFixture(dir,'ur5',[15,16])
 const files=readdirSync(dir)
 const first=await checkFolder(dir)
 assert.deepEqual(readdirSync(dir),files)
 assert.deepEqual([first.savedLabels,first.pairedCuts,first.continuousComparisons],[0,1,0])
 const {data,bytes,jobs,pairs}=prepareFolder(dir)
 assert.deepEqual(pairs,[{first:sparseId(15),last:sparseId(16),left:428,right:0}])
 assert.equal(jobs.at(-1)!.id,sparseId(16))
 assert.equal(jobs.at(-1)!.camera.file,'field-ur5-16-1.mp4')
 attach()
 const file=new File([new Uint8Array(readFileSync(join(dir,'kinetic-labels.json')))],'kinetic-labels.json')
 await importLabels(data,new Uint8Array(bytes).buffer,file)
 assert.equal((await checkFolder(dir)).savedLabels,2)
 const reviewed=decide(fromField(data,sparseId(16)),'keep',true)
 const restored=restoreReview(fromField(data),JSON.stringify(reviewFile(reviewed)))
 const zip=unzipSync(exportSplit(restored,{semantic:true,pending:false,trim:false,windows:{history:2,horizon:16}}))
 const record=JSON.parse(strFromU8(zip['training/annotations.jsonl']))
 assert.equal(record.episode_index,sparseId(16))
 assert.equal(record.annotation.window.first,sparseId(15))
 const csv=strFromU8(zip['train.csv']).trimEnd().split('\n')
 assert.equal(csv.length,317)
 assert.equal(csv[1],p.csv.split('\n').find(row=>row.startsWith(sparseId(16)+',0,')))
 writeFileSync(join(dir,p.episodes[1].cameras[1].file),'wrong camera')
 await assert.rejects(checkFolder(dir),/Mismatched camera/)
})
test('reject ambiguous camera paths, missing sibling recordings and inconsistent task or channel metadata',()=>{
 const {p,labels}=reordered('ur5',[15,16])
 const data=fieldData(p)
 const check=()=>planMining(data)
 const cam=p.episodes[0].cameras[0],original=cam.original
 cam.original=p.episodes[0].cameras[1].original
 assert.throws(check,/Camera source/)
 cam.original=original
 p.cameras[1]='wrist'
 assert.throws(check,/camera roles/)
 p.cameras[1]='global'
 p.episodes[0].source=null
 assert.throws(check,/pre\/post/)
 p.episodes[0].source=p.episodes[1].source
 data.report.episodes[0].samples[0].taskIndex=13
 assert.throws(check,/source task/)
 data.report.episodes[0].samples[0].taskIndex=data.report.episodes[0].samples[1].taskIndex
 const action=p.actions[0]
 p.actions[0]=p.actions[2]
 assert.throws(check,/channels/)
 p.actions[0]=action
 p.robot='unrecognized'
 assert.throws(check,/robot type/)
 p.robot='ur5'
 labels[1].related=[{episode:0,score:.9}]
 assert.throws(()=>validate(data,labels),/recorded frames/)
})

// A direct exhaustive implementation checks the optimized peak search and tie breaking.
function exhaustive(g:number[]){
 const low=Math.min(...g),range=Math.max(...g)-low
 const peaks=g.map((_,i)=>i).filter(i=>g[i]>low+.43*range&&g[i]>=g[i-1]&&g[i]>g[i+1])
 const result:Cycle[]=[]
 let best=0
 for(const l of peaks)for(const r of peaks){
  if(r-l<20)continue
  const min=Math.min(...g.slice(l,r)),dip=Math.min(g[l],g[r])-min
  if(dip<.12*range)continue
  const h=min+.45*dip
  let a=l,b=r
  while(a<r&&g[a]>=h)a++
  while(b>l&&g[b-1]>=h)b--
  const score=dip*Math.sqrt(b-a)
  if(b-a>=12&&score>best){
   best=score
   result[0]={close:a,open:b,wrist:Math.min(a+11,b-1)}
  }
 }
 return result
}
function analog(g:number[]){
 const ep={status:'inspect',samples:g.map(n=>({action:[n,123]}))} as TrajectoryEpisode
 return cycles(ep,false,0)
}
test('optimized analog grip intervals match exhaustive search on quantized, noisy and tied traces',()=>{
 let seed=59
 for(let i=0;i<120;i++){
  const g=Array.from({length:61+i},()=>{
   seed=(seed*16807)%2147483647
   return Math.floor((seed/2147483647)*(i%11))-4
  })
  assert.deepEqual(analog(g),exhaustive(g))
 }
})
test('a full-length alternating trace can be inspected without allocating a copy per pair',()=>{
 const g=Array.from({length:25000},(_,i)=>i%2)
 assert.deepEqual(analog(g),[{close:2,open:24997,wrist:13}])
})

test('a tagged post segment can precede its sibling in a source export',()=>{
 const {p,labels}=reordered('ur5',[15,16])
 const [header,...rows]=p.csv.trimEnd().split('\n')
 p.episodes.reverse()
 p.csv=[header,...p.episodes.flatMap(e=>rows.filter(r=>r.startsWith(e.id+',')))].join('\n')+'\n'
 const data=fieldData(p)
 assert.deepEqual(planMining(data).pairs,[{first:sparseId(15),last:sparseId(16),left:428,right:0}])
 validate(data,labels.reverse())
})
test('motion-only folders explain the missing profile without exposing unsupported label controls',async()=>{
 const {p}=reordered('so101',[0])
 p.robot='unknown'
 const {importFolder}=await import('../src/field.ts')
 const files=p.episodes[0].cameras.map(c=>new File([new Uint8Array(readFileSync('public/assets/'+c.file))],c.file))
 const d=await importFolder([...files,new File([JSON.stringify(p)],'field-case.json')])
 const check=d.field.inspection!
 assert('reason' in check&&check.reason.includes('robot type'))
 assert.equal(d.field.annotations,undefined)
 assert.equal(d.report.frameCount,p.frames)
})
