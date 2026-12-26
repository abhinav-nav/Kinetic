import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {strFromU8,unzipSync} from 'fflate'
import {fieldData,fieldStats,boundaries,orientationChange,importFolder,type Key,type Pack} from '../src/field.ts'
import {command,fromField,reviewFile,restoreReview} from '../src/desk.ts'
import {plan,exportSplit} from '../src/training.ts'
const read=(key:Key):Pack=>JSON.parse(readFileSync('public/assets/field-'+key+'.json','utf8'))
const ur=fieldData(read('ur5'),'ur5'),so=fieldData(read('so101'),'so101')

test('all physical observations align with their camera indexes, with separate angles and gripper channels',()=>{
 assert.equal(ur.report.frameCount+so.report.frameCount,39791)
 assert.equal(ur.report.episodeCount+so.report.episodeCount,103)
 const e=ur.report.episodes[0]
 assert.equal(command(e,0,12),e.samples[0].action[6])
 assert.equal(command(e,0,6),null)
 assert.equal(e.issues[0].startFrame,20)
 assert.match(e.issues[0].message,/6.279 rad.*0.40°/)
 assert.equal(orientationChange([0,0,0],[0,0,2*Math.PI]),0)
 assert(Math.abs(orientationChange([0,0,0],[Math.PI/2,0,0])-90)<1e-8)
 assert.deepEqual(fieldStats(ur),{groups:34,pairs:19,edge:0,trim:0,repeats:0,whileChanged:0,measured:42,commanded:57})
})
test('stationary margins preserve context and camera repeats do not cause holds',()=>{
 assert.deepEqual(fieldStats(so),{edge:48,trim:1964,repeats:703,whileChanged:8,groups:0,pairs:0,measured:0,commanded:0})
 assert.equal(so.report.issues.filter(x=>x.kind==='idle_edge').length,74)
 assert.deepEqual(boundaries(so.report.episodes[27]),{a:38,b:356})
 assert.deepEqual(boundaries(so.report.episodes[32]),{a:49,b:348})
 assert.deepEqual(boundaries(so.report.episodes[34]),{a:0,b:336})
 assert(so.report.episodes.every(e=>e.status!=='hold'))
})
test('no original recording crosses a partition even after explicit exclusion',()=>{
 const data=fromField(ur),opt={pending:true,trim:false}
 const a=plan(data,opt)
 assert.equal(a.overlap,6)
 assert.equal(a.train,44);assert.equal(a.validation,9)
 const train=new Set(a.items.filter(x=>x.split==='train').map(x=>x.group))
 assert(!a.items.some(x=>x.split==='validation'&&train.has(x.group)))
 assert.equal(a.items[13].split,a.items[14].split)
 data.checks[13]={decision:'exclude'}
 const b=plan(data,opt)
 assert.equal(b.items[13].rows,0)
 assert.equal(b.items[14].split,a.items[14].split)
 assert.equal(plan(data,{...opt,pending:false}).rows,0)
 assert.throws(()=>exportSplit(data,{...opt,pending:false}))
})
test('training ZIP preserves exact CSV rows and frame numbers, omits excluded and held episodes',()=>{
 const data=fromField(so),opt={pending:true,trim:true}
 const r=plan(data,opt)
 assert.equal(r.rows,17214)
 const all=data.field!.pack.csv.trimEnd().split('\n')
 const episodes=data.report.episodes.slice()
 episodes[1]={...episodes[1],status:'hold'}
 data.report={...data.report,episodes}
 data.checks[0]={decision:'exclude'}
 const files=unzipSync(exportSplit(data,opt))
 const manifest=JSON.parse(strFromU8(files['manifest.json']))
 assert.equal(manifest.draft,true)
 for(const name of ['train','validation']){
  const rows=strFromU8(files[name+'.csv']).trimEnd().split('\n')
  assert.deepEqual(rows,all.filter((line,i)=>{
   if(!i)return true
   const [e,f]=line.split(',',2).map(Number),item=manifest.items[e]
   return e>1&&item.split===name&&f>=item.first&&f<item.endExclusive
  }))
 }
})
test('restoring decisions requires matching revision and bounds and ignores edited findings',()=>{
 const data=fromField(so)
 data.checks[0]={decision:'keep',note:'intentional dwell'}
 const file=structuredClone(reviewFile(data))
 file.episodes[0].issues=[]
 const restored=restoreReview(fromField(so),JSON.stringify(file))
 assert.deepEqual(restored.checks[0],data.checks[0])
 assert(restored.report.episodes[0].issues.length)
 assert.throws(()=>restoreReview(fromField(ur),JSON.stringify(file)))
 file.episodes[0].frames++
 assert.throws(()=>restoreReview(fromField(so),JSON.stringify(file)))
})
test('local folder verifies every clip and rejects misaligned or substituted inputs',async()=>{
 const p=read('so101')
 p.episodes=p.episodes.slice(0,1);p.frames=p.episodes[0].frames
 p.csv=p.csv.split('\n').slice(0,p.frames+1).join('\n')+'\n'
 const manifest=new File([JSON.stringify(p)],'field-mine.json')
 const cams=p.episodes[0].cameras.map(c=>new File([new Uint8Array(readFileSync('public/assets/'+c.file))],c.file))
 assert.equal((await importFolder([manifest,...cams])).report.frameCount,p.frames)
 await assert.rejects(importFolder([manifest,cams[0]]))
 await assert.rejects(importFolder([manifest,cams[0],new File(['bad'],cams[1].name)]),/does not match/)
 p.episodes[0].frames++
 assert.throws(()=>fieldData(p))
})
