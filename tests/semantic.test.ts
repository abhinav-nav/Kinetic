import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {unzipSync,strFromU8} from 'fflate'
import {fieldData,type Key} from '../src/field.ts'
import {readTabReview,saveTabReview} from '../src/reviewSession.ts'
import {attach} from '../src/mining.ts'
import {importLabels,validate} from '../src/sidecar.ts'
import {canUse,type Label} from '../src/semantic.ts'
import {context,guard,profile} from '../src/evidence.ts'
import {decide,fromField,restoreReview,reviewFile,queue,reviewed} from '../src/desk.ts'
import {countWindows,defaultWindows} from '../src/actionWindows.ts'
import {plan,exportSplit,taskCoverage} from '../src/training.ts'
import {hash} from '../scripts/semantic/gateway.ts'
import results from '../src/mined.json'
import bench from '../src/mining-bench.json'

const opt={pending:false,trim:false,semantic:true}
async function recording(key:Key='ur5'){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const buffer=new Uint8Array(bytes).buffer
 const d=fieldData(JSON.parse(bytes.toString('utf8')),key)
 await attach(d,buffer,key)
 return {d,buffer,labels:d.field.annotations!.labels}
}
test('all camera references, gripper intervals and review gates rejoin the recorded set',async()=>{
 for(const [key,total,ready,rows] of [['ur5',78,45,18911],['so101',50,50,19178],['d1v1',50,49,21162]] as const){
  const {d,labels}=await recording(key)
  validate(d,labels)
  assert.equal(labels.flatMap(l=>l.events).length,total)
  assert.equal(labels.filter(canUse).length,ready)
  const data=fromField(d)
  const draft=plan(data,{...opt,pending:true})
  assert.equal(draft.rows,rows)
  assert.equal(draft.pending,ready)
  assert.equal(plan(data,opt).rows,0)
  const val=new Set(draft.items.filter(x=>x.split==='validation').map(x=>x.group))
  assert(!draft.items.some(x=>x.split==='train'&&val.has(x.group)))
  for(const l of labels)if(!canUse(l)){
   assert.equal(draft.items[l.episode].rows,0)
   assert.throws(()=>decide({...data,episode:l.episode},'keep',true))
  }
 }
})
test('confirmed task stays bound to its exact wording, source bytes, run and decision',async()=>{
 const {d,labels,buffer}=await recording()
 const data=fromField(d,16)
 assert.equal(plan(decide(data,'keep'),opt).rows,0)
 const reviewed=decide(data,'keep',true)
 const confirmed=reviewFile(reviewed)
 const restored=restoreReview(data,JSON.stringify(confirmed))
 assert.equal(restored.checks[16].accepted,labels[16].proposed.instruction)
 assert.equal(plan(restored,opt).rows,316)
 assert.equal(plan(decide({...restored,episode:16},undefined),opt).rows,0)
 assert.throws(()=>restoreReview(data,JSON.stringify({...confirmed,semanticRun:'unrelated'})))
 confirmed.episodes[16].accepted='Return a red cube.'
 assert.throws(()=>restoreReview(data,JSON.stringify(confirmed)))
 new Uint8Array(buffer)[0]^=1
 await assert.rejects(attach(d,buffer,'ur5'))
})
test('recovery evidence, target order and one-frame pulses override model support',async()=>{
 const {d,labels}=await recording()
 const l=labels[16],ep=d.field.pack.episodes[16]
 assert.equal(l.window!.scene.choice,'blue')
 assert.equal(l.events[0].frame,155)
 assert.deepEqual(labels.filter(l=>l.proposed.kind==='recovery').map(l=>l.episode),[14,16,18,22,28,33,35,41,46])
 assert(labels[22].flags.includes('Brief gripper pulse'))
 const e=context(ep.task,l.events,l.window,labels[15].events)
 const altered={...l.proposed,instruction:'Return the red cylinder to the box.'}
 const flags=guard(e,l.events,altered,l.check,ep.part)
 assert(flags.includes('Missing distractor constraint')&&flags.includes('Target order mismatch')&&flags.includes('Recovery target mismatch'))
})
test('training rows differ only by task index, even with optional trimming',async()=>{
 for(const key of ['ur5','so101','d1v1'] as const){
  const {d,labels}=await recording(key)
  const data=fromField(d)
  const zip=unzipSync(exportSplit(data,{...opt,pending:true,trim:true}))
  const jsonl=(s:string)=>strFromU8(zip['training/'+s+'.jsonl']).trim().split('\n').map(x=>JSON.parse(x))
  const tasks=jsonl('tasks'),links=jsonl('annotations')
  assert.equal(links.length,labels.filter(canUse).length)
  for(const split of ['train.csv','validation.csv']){
   const raw=strFromU8(zip[split]).trim().split('\n')
   const revised=strFromU8(zip['training/'+split]).trim().split('\n')
   assert.equal(raw.length,revised.length)
   for(let i=1;i<raw.length;i++){
    const v=revised[i].split(','),l=labels[+v[0]]
    assert(canUse(l))
    assert.equal(tasks[+v[3]].task,l.proposed.instruction)
    v[3]=raw[i].split(',')[3]
    assert.equal(v.join(','),raw[i])
   }
  }
 }
})
test('a local folder cannot import a different event sequence or erase its hold flags',async()=>{
 const {d,buffer,labels}=await recording()
 async function load(rows:Label[]){
  const payload={version:'kinetic.folder.v1',source:hash(Buffer.from(buffer)),models:d.field.annotations!.models,labels:rows}
  const file=new File([JSON.stringify({run:hash(JSON.stringify(payload)),...payload})],'kinetic-labels.json')
  await importLabels(d,buffer,file)
 }
 await load(labels)
 const tampered=structuredClone(labels)
 tampered[22].flags=[]
 await assert.rejects(load(tampered),/flags/)
 tampered[22]=labels[22]
 tampered[16].events[0].frame++
 await assert.rejects(load(tampered),/frames/)
 d.field.pack.cameras.reverse()
 assert.throws(()=>profile(d))
})
test('published benchmarks retain control errors, duplicates and all five model families',()=>{
 assert.equal(bench.run,results.id)
 assert.equal(Object.keys(results.receipts).length,267)
 assert.equal(bench.models.length,5)
 assert.deepEqual(bench.recovery.clef,{tp:17,tn:13,fp:2,fn:2})
 assert.deepEqual(bench.recovery.local,{tp:14,tn:12,fp:3,fn:5})
 assert.equal(bench.sections.reduce((n,s)=>n+s.falseSupport,0),1)
 assert.equal(bench.sections.reduce((n,s)=>n+s.uniqueControls,0),15)
 const rows=bench.sections.flatMap(s=>s.rows)
 assert.equal(rows.length,178)
 assert.equal(rows.filter(r=>r.clef===r.expected).length,177)
 assert.equal(rows.filter(r=>r.baseline===r.expected).length,175)
})

test('filtered decisions wrap within the review queue and retain withheld cases for inspection',async()=>{
 const {d}=await recording()
 let data=fromField(d,16)
 assert.equal(queue(data,'subset',true).length,19)
 assert.equal(queue(data,'eligible',true).length,45)
 assert.equal(queue(data,'unresolved',true).length,8)
 assert.equal(queue(data,'recovery',false).length,0)
 assert.deepEqual(queue(data,'recovery',true).map(x=>x.n),[14,16,18,22,28,33,35,41,46])
 for(const expected of [16,18,22,28,33,35,41,46,14]){
  assert.equal(data.episode,expected)
  data=decide(data,'exclude',false,'recovery',true)
 }
 assert.equal(data.episode,14)
 assert.equal(queue(data,'pending',true).length,44)
 assert(queue(data,'recovery',true).every(x=>reviewed(data.checks[x.n],true)))
})
test('keeping motion leaves a separate label decision pending',async()=>{
 const {d}=await recording()
 const raw=decide(fromField(d,16),'keep')
 assert.equal(queue(raw,'pending',false).length,52)
 assert.equal(queue(raw,'pending',true).length,53)
 const confirmed=decide({...raw,episode:16},'keep',true,'subset',true)
 assert.equal(confirmed.episode,17)
 assert.equal(queue(confirmed,'pending',true).length,52)
 assert.equal(plan(confirmed,opt).rows,316)
})

test('tab copies exclude private files and reject stale or altered decisions',async()=>{
 const {d}=await recording()
 const store=new Map<string,string>()
 const tab={getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>{store.set(k,v)},removeItem:(k:string)=>{store.delete(k)}}
 const source=fromField(d,16)
 const reviewedData=decide(source,'keep',true)
 reviewedData.checks[16].note='Checked release'
 assert.equal(store.size,0)
 assert(saveTabReview(reviewedData,true,tab))
 assert.equal(store.size,1)
 const [key,text]=[...store.entries()][0]
 assert(!text.includes('issues')&&!text.includes('cameras')&&!text.includes('samples'))
 const other=readTabReview(source,tab)
 assert.deepEqual(other.checks[16],reviewedData.checks[16])
 assert.equal(other.episode,16)
 assert.equal(other.tabSave,'on')
 assert(!saveTabReview({...source,field:{...d.field,files:new Map()}},true,tab))
 assert(!saveTabReview({...source,field:{...d.field,key:undefined}},true,tab))
 assert(!saveTabReview(source,true,{...tab,setItem(){throw Error('Quota')}}))
 const modified=JSON.parse(text)
 modified.semanticRun='another-run'
 store.set(key,JSON.stringify(modified))
 assert.equal(readTabReview(source,tab).tabSave,'unavailable')
 assert.deepEqual(readTabReview(source,tab).checks,{})
 modified.semanticRun=d.field.annotations!.run
 modified.episodes[16].accepted='Move a red object'
 store.set(key,JSON.stringify(modified))
 assert.equal(readTabReview(source,tab).tabSave,'unavailable')
 assert(saveTabReview(source,false,tab))
 assert.equal(store.size,0)
})

test('padding counts cover single-frame episodes, overlapping edges and invalid horizons',()=>{
 const items=[1,2,1].map((rows,episode)=>({episode,rows,split:'train',first:0,cameras:[]}))
 assert.deepEqual(countWindows(items,'train',{history:3,horizon:4}),{anchors:4,full:0,padded:4,crossings:4,maskedStates:7,maskedActions:11})
 assert.deepEqual(countWindows(items,'validation',defaultWindows),{anchors:0,full:0,padded:0,crossings:0,maskedStates:0,maskedActions:0})
 assert.equal(countWindows(items,'train',{history:1,horizon:1}).full,4)
 for(const [history,horizon] of [[0,1],[9,1],[1,65],[1,0],[1.5,16],[1,NaN]])
  assert.throws(()=>countWindows(items,'train',{history,horizon}),/action steps/)
})
test('recording holdout exposes a validation-only instruction and counts recoveries by partition',async()=>{
 const {d,labels}=await recording()
 const data=fromField(d)
 const draft=plan(data,{...opt,pending:true})
 const coverage=taskCoverage(data,draft)
 assert.deepEqual(coverage.train,{instructions:12,recoveries:6})
 assert.equal(coverage.validation.recoveries,2)
 assert.deepEqual(coverage.validationOnly,[{instruction:labels[16].proposed.instruction,episodes:[16],rows:316}])
 const confirmed=decide({...data,episode:16},'keep',true)
 const csv=unzipSync(exportSplit(confirmed,opt))
 assert('training/coverage.json' in csv&&!('training/windows.json' in csv)&&!('training/train.npz' in csv))
 assert.deepEqual(JSON.parse(strFromU8(csv['training/coverage.json'])).validationOnly,coverage.validationOnly)
 assert.throws(()=>exportSplit(confirmed,{...opt,semantic:false,windows:defaultWindows}),/semantic export/)
})
