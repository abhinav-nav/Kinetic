import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fieldData,type Key} from '../src/field.ts'
import {attach} from '../src/mining.ts'
import {fromField,restoreReview,reviewFile,type Dataset} from '../src/desk.ts'
import {compareSplits,filteredCopy} from '../src/overlap.ts'
import {makeFlag} from '../src/labelFlags.ts'
import {plan} from '../src/training.ts'
import {reordered,sparseId} from './robotics/relayout.ts'

const scope={semantic:true,trim:false}
const sha=(text:string)=>createHash('sha256').update(text).digest('hex')
async function reference(key:Key='ur5'){
 const b=readFileSync('public/assets/field-'+key+'.json')
 const source=fieldData(JSON.parse(b.toString()),key)
 await attach(source,new Uint8Array(b).buffer,key)
 return fromField(source)
}
function subset(key:Key='ur5',ids=key==='ur5'?[15,16]:[0,1]){
 const {p,labels}=reordered(key,ids)
 const result=fieldData(p)
 result.field.manifestHash=sha(JSON.stringify(p))
 result.field.annotations={run:sha(JSON.stringify(labels)),labels,models:['clef']}
 return fromField(result)
}
function accept(d:Dataset,id:number){
 const proposal=d.field!.annotations!.labels.find(l=>l.episode===id)!
 d.checks[id]={decision:'keep',accepted:proposal.proposed.instruction}
}
test('the UR5 cut in another partition is counted once across two cameras and reordered signals',async()=>{
 const base=await reference(),batch=subset()
 base.checks[16]={note:'Do not copy this text'}
 const {reviewed,draft}=await compareSplits(base,batch,scope)
 assert.equal(reviewed.here.rows,0)
 assert.equal(reviewed.summary.affectedRows,0)
 assert.equal(draft.here.rows,16573)
 assert.equal(draft.there.rows,745)
 assert.deepEqual(draft.summary,{affectedRows:745,crossRows:745,repeatRows:745,crossRepeatRows:745,
  groups:1,crossGroups:1,remainingTrain:13137,remainingValidation:2691})
 assert.deepEqual(draft.matches.map(m=>[m.episode,m.otherEpisode,m.partition,m.otherPartition,m.match]),
  [15,16].map(id=>[id,sparseId(id),'validation','train','both']))
 assert.equal(draft.here.reviewSha256,sha(JSON.stringify(reviewFile(base))))
 assert.doesNotMatch(JSON.stringify(draft),/Do not copy|blue cube|\.mp4|\/Users|EvntCN|\.csv|20261111_/)
 const isolated=filteredCopy(base,draft)
 assert.equal(isolated.checks[16].note,base.checks[16].note)
 assert.deepEqual(Object.keys(isolated.checks),['15','16'])
 assert(!base.checks[16].decision)
 const restored=restoreReview(base,JSON.stringify(reviewFile(isolated)))
 const rerun=await compareSplits(restored,batch,scope)
 assert.equal(rerun.draft.here.rows,15828)
 assert.deepEqual(rerun.draft.matches,[])
 const reverse=await compareSplits(batch,base,scope)
 assert.throws(()=>filteredCopy(batch,reverse.draft),/No separate/)
})

test('same-partition repeats are separate from crossover, including trimmed motion by original index',async()=>{
 for(const [key,same,cross] of [['d1v1',396,377],['so101',449,416]] as const){
  const source=await reference(key),batch=subset(key)
  const full=await compareSplits(batch,source,scope)
  assert.equal(full.draft.summary.affectedRows,same+cross)
  assert.equal(full.draft.summary.crossRepeatRows,cross)
  assert.equal(full.draft.summary.crossRows,cross)
  assert.equal(full.draft.summary.crossGroups,1)
  const clipped=await compareSplits(batch,source,{...scope,trim:true})
  const remaining=plan(batch,{...scope,trim:true,pending:true}).rows
  assert.equal(clipped.draft.summary.repeatRows,remaining)
  if(key==='so101')assert(remaining<same+cross)
 }
})

test('an omitted cut still connects active siblings without inventing repeated motion',async()=>{
 const base=await reference(),batch=subset()
 accept(base,15);accept(batch,sparseId(16))
 const {reviewed}=await compareSplits(base,batch,scope)
 assert.equal(reviewed.matches.length,1)
 const m=reviewed.matches[0]
 assert.equal(m.match,'linked')
 assert.equal(m.episode,15)
 assert.equal(m.otherEpisode,sparseId(16))
 assert.equal(reviewed.summary.crossRows,429)
 assert.equal(reviewed.summary.repeatRows,0)
 assert.deepEqual(reviewed.excluded,[15,16])
})

test('matching filenames, source tags and episode IDs alone cannot cause a match',async()=>{
 const a=subset(),b=subset()
 const scope={semantic:false,trim:false}
 for(const clip of b.field!.pack.episodes)for(const c of clip.cameras)c.sha256=sha(c.sha256)
 const motion=(await compareSplits(a,b,scope)).draft
 assert(motion.matches.every(row=>row.match==='motion'))
 assert.equal(motion.summary.repeatRows,745)
 for(const ep of b.report.episodes)ep.samples[1].state![0]=999
 assert.deepEqual((await compareSplits(a,b,scope)).draft.matches,[])
 const ref=a.field!.pack.episodes[0].cameras[0]
 b.field!.pack.episodes[0].cameras[0].sha256=ref.sha256
 const only=(await compareSplits(a,b,scope)).draft
 assert.equal(only.summary.repeatRows,0)
 assert.equal(only.summary.affectedRows,745)
 assert.deepEqual(only.matches.map(m=>m.match),['camera','linked'])
})

test('a shared trace in multiple other groups counts once, with validation exposure first',async()=>{
 const a=subset('d1v1',[0]),b=subset('d1v1')
 b.report.episodes[1]=structuredClone(b.report.episodes[0])
 b.report.episodes[1].episodeIndex=sparseId(1)
 const {draft}=await compareSplits(a,b,{semantic:false,trim:false})
 assert.equal(draft.matches.length,1)
 assert.equal(draft.summary.affectedRows,396)
 assert.equal(draft.summary.repeatRows,396)
 assert.equal(draft.summary.crossRepeatRows,396)
 assert.equal(draft.matches[0].otherEpisode,sparseId(1))
})

test('unknown data and missing fingerprints fail closed, unlabelled sources compare as motion',async()=>{
 const base=await reference(),batch=subset()
 delete batch.field!.annotations
 const result=await compareSplits(base,batch,scope)
 assert.equal(result.draft.there.scope.semantic,false)
 assert.equal(result.draft.summary.crossRows,745)
 delete batch.field!.manifestHash
 await assert.rejects(compareSplits(batch,base,scope),/verify/)
 delete batch.field
 await assert.rejects(compareSplits(base,batch,scope),/LeRobot project/)
})

test('a filtered copy retains the evidence for a challenged sibling without carrying over its partner’s approval',async()=>{
 const base=await reference(),batch=subset()
 accept(base,15)
 const flag=makeFlag(base.field!,16,{reason:'recovery',camera:1,frame:155,suggestion:'',comment:'Check contact before release.'})
 base.checks[16]={decision:'flag',flag}
 const {draft}=await compareSplits(base,batch,scope)
 assert.deepEqual(draft.excluded,[15,16])
 assert.doesNotMatch(JSON.stringify(draft),/Check contact before release/)
 const copy=filteredCopy(base,draft)
 assert.deepEqual(copy.checks[16],base.checks[16])
 assert.equal(copy.checks[15].accepted,undefined)
 assert.equal(copy.checks[15].decision,'exclude')
 assert.equal(base.checks[15].decision,'keep')
 const restored=restoreReview(base,JSON.stringify(reviewFile(copy)))
 assert.deepEqual(restored.checks[16].flag,flag)
 assert.equal((await compareSplits(restored,batch,scope)).draft.summary.affectedRows,0)
})
