import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {reordered,sparseId} from './robotics/relayout.ts'
import {unzipSync,strFromU8} from 'fflate'
import {fieldData,type Key} from '../src/field.ts'
import {readTabReview,saveTabReview} from '../src/reviewSession.ts'
import {makeFlag,checkedFlag,exportFlags,previewFlags,isFlagFile} from '../src/labelFlags.ts'
import {attach} from '../src/mining.ts'
import {importLabels,validate} from '../src/sidecar.ts'
import {canUse,checkReturns,returnConflict,type Label} from '../src/semantic.ts'
import {context,guard,profile} from '../src/evidence.ts'
import {decide,fromField,restoreReview,reviewFile,queue,reviewed} from '../src/desk.ts'
import {countWindows,defaultWindows} from '../src/actionWindows.ts'
import {gripCounts,gripTargets} from '../src/grips.ts'
import {plan,exportSplit,exportWithCameras,taskCoverage} from '../src/training.ts'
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
 for(const [key,total,ready,rows] of [['ur5',78,40,16573],['so101',50,50,19178],['d1v1',50,49,21162]] as const){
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
 assert.equal(queue(data,'eligible',true).length,40)
 assert.equal(queue(data,'unresolved',true).length,13)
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
 assert.deepEqual(coverage.train,{instructions:9,recoveries:6})
 assert.equal(coverage.validation.recoveries,2)
 assert.deepEqual(coverage.validationOnly,[{instruction:labels[16].proposed.instruction,episodes:[16],rows:316}])
 const confirmed=decide({...data,episode:16},'keep',true)
 const csv=unzipSync(exportSplit(confirmed,opt))
 assert('training/coverage.json' in csv&&!('training/windows.json' in csv)&&!('training/train.npz' in csv))
 assert.deepEqual(JSON.parse(strFromU8(csv['training/coverage.json'])).validationOnly,coverage.validationOnly)
 assert.throws(()=>exportSplit(confirmed,{...opt,semantic:false,windows:defaultWindows}),/semantic export/)
})

test('a flag withdraws a prior confirmation and blocks raw and labelled splits, including drafts',async()=>{
 const {d,labels}=await recording()
 const data=fromField(d,16)
 const confirmed=decide(data,'keep',true)
 const flag=makeFlag(d.field,16,{reason:'recovery',camera:0,frame:257,suggestion:'Inspect the blue cube placement.',comment:'Check the release.'})
 const changed=decide({...confirmed,episode:16},'flag',false,'recovery',true,flag)
 assert.equal(changed.episode,16)
 assert.equal(changed.checks[16].accepted,undefined)
 assert.equal(queue(changed,'flagged',true).length,1)
 assert.equal(queue(changed,'eligible',true).length,39)
 assert.equal(queue(changed,'pending',true).length,52)
 assert.throws(()=>decide(changed,'keep',true),/Reopen/)
 assert.throws(()=>decide(changed,'flag'),/evidence/)
 for(const semantic of [true,false])for(const pending of [true,false]){
  const cfg={semantic,pending,trim:false}
  const report=plan(changed,cfg)
  assert.equal(report.items[16].rows,0)
  assert.equal(report.items[16].split,'omit')
  if(!pending){assert.throws(()=>exportSplit(changed,cfg),/No eligible/);continue}
  const zip=unzipSync(exportSplit(changed,cfg))
  assert.equal(JSON.parse(strFromU8(zip['review.json'])).episodes[16].flag.frame,257)
  for(const file of ['train.csv','validation.csv'])assert(!/^16,/m.test(strFromU8(zip[file])))
  if(semantic){
   assert.deepEqual(JSON.parse(strFromU8(zip['training/coverage.json'])).validationOnly,[])
   assert(!strFromU8(zip['training/annotations.jsonl']).includes('"episode_index":16,'))
   assert(!strFromU8(zip['training/tasks.jsonl']).includes(flag.suggestion))
  }
 }
 const line=JSON.parse(exportFlags(changed))
 assert.equal(line.evidence.view,'global')
 assert.equal(line.evidence.sourceFrame,257)
 assert.equal(line.evidence.timestamp,d.report.episodes[16].samples[257].time)
 assert.equal(line.evidence.proposalText,labels[16].proposed.instruction)
 assert.equal(line.annotation.proposed.id,labels[16].proposed.id)
 assert.equal(line.status,'needs_review')
 const reset=decide(changed,undefined)
 assert.equal(reset.checks[16].flag,undefined)
 assert.equal(plan(reset,opt).rows,0)
 assert.equal(plan(reset,{...opt,pending:true}).items[16].rows,316)
 assert.throws(()=>exportFlags(reset))
})
test('flags rejoin the original run, source frame, camera and proposal across files and tab recovery',async()=>{
 const {d,labels}=await recording('so101')
 const data=fromField(d,27)
 const flag=makeFlag(d.field,27,{reason:'object',frame:101,camera:1,suggestion:'Inspect the red cube.',comment:'Check the wrist.'})
 assert(flag.sourceFrame>101)
 const flagged=decide(data,'flag',false,'all',true,flag)
 const body=reviewFile(flagged)
 const restore=(file:unknown)=>restoreReview(data,JSON.stringify(file))
 assert.deepEqual(restore(body).checks[27].flag,flag)
 for(const patch of [{camera:0},{camera:2},{frame:-1},{frame:101.5},{frame:100},{sourceFrame:101},{reason:'skip'},
  {sha256:'wrong'},{run:'wrong'},{proposalId:'wrong'},{proposalText:'wrong'},{episode:28},{suggestion:labels[27].proposed.instruction},
  {comment:'x'.repeat(601)},{reason:'other',comment:''},{accepted:true}]){
  const other=structuredClone(body)
  Object.assign(other.episodes[27].flag!,patch)
  assert.throws(()=>restore(other),/revision/)
 }
 assert.throws(()=>restore({...body,semanticRun:'wrong'}))
 assert.throws(()=>checkedFlag(d.field,26,flag))
 for(const patch of [{decision:'pending'},{decision:'keep'},{flag:undefined},{accepted:labels[27].proposed.instruction}]){
  const wrong=structuredClone(body)
  Object.assign(wrong.episodes[27],patch)
  assert.throws(()=>restore(wrong))
 }
 const cache=new Map<string,string>()
 const storage={getItem:(k:string)=>cache.get(k)??null,setItem:(k:string,v:string)=>{cache.set(k,v)},removeItem:(k:string)=>{cache.delete(k)}}
 assert(saveTabReview(flagged,true,storage))
 assert.deepEqual(readTabReview(data,storage).checks[27].flag,flag)
})
test('a suggested correction on a withheld proposal cannot relax a machine hold',async()=>{
 const {d}=await recording()
 const data=fromField(d,22)
 const flag=makeFlag(d.field,22,{reason:'action',camera:1,frame:0,comment:'Pulse too short.',suggestion:'Return the blue cube to the box.'})
 const flagged=decide(data,'flag',false,'all',true,flag)
 assert.equal(queue(flagged,'unresolved',true).length,13)
 const clear=decide(flagged,undefined)
 assert.throws(()=>decide(clear,'keep',true))
 assert.equal(plan(clear,{...opt,pending:true}).items[22].split,'omit')
})

test('flag imports preview the complete batch and bind immutable evidence before replacing any decisions',async()=>{
 const {d}=await recording()
 const base=fromField(d,16)
 let sample=base
 for(const episode of [16,18]){
  const flag=makeFlag(d.field,episode,{reason:'action',frame:12,camera:1,suggestion:'',comment:'Check the interval.'})
  sample=decide({...sample,episode},'flag',false,'all',true,flag)
 }
 const lines=exportFlags(sample)
 assert(isFlagFile(lines))
 assert(!isFlagFile(d.field.pack.csv))
 let reviewed=decide(base,'keep',true)
 reviewed=decide({...reviewed,episode:14},'keep',true)
 reviewed.checks[16].note='Original problem'
 const next=previewFlags(reviewed,lines)
 assert.equal(next.affected,1)
 assert.equal(next.next.episode,16)
 assert.equal(next.next.checks[16].accepted,undefined)
 assert.equal(next.next.checks[16].note,'Original problem')
 assert.equal(next.next.checks[14].accepted,reviewed.checks[14].accepted)
 assert.equal(exportFlags(next.next),lines)
 assert.equal(plan(next.next,opt).rows,d.field.pack.episodes[14].frames)
 const [a,b]=lines.trim().split('\n')
 assert.throws(()=>previewFlags(reviewed,a+'\n'+a))
 assert.throws(()=>previewFlags(reviewed,a+'\ninvalid'))
 for(const patch of [{episode_index:19},{status:'approved'},{source:{}},{version:'other'},{annotation:{}},{evidence:{}}]){
  const invalid=JSON.stringify({...JSON.parse(b),...patch})
  assert.throws(()=>previewFlags(reviewed,a+'\n'+invalid),/Flag 2/)
 }
 const wrong=JSON.parse(b)
 wrong.annotation.events[0].frame++
 assert.throws(()=>previewFlags(reviewed,a+'\n'+JSON.stringify(wrong)),/Flag 2/)
 assert(reviewed.checks[16].accepted)
 assert.equal(reviewed.checks[18],undefined)
})

test('return wording needs a matching earlier grip and displacement even when Prism supports the colors',async()=>{
 const {d,labels}=await recording()
 const data=fromField(d)
 const queueIds=[20,24,43,50,52]
 assert.deepEqual(labels.filter(returnConflict).map(l=>l.episode),queueIds)
 assert.deepEqual(bench.sections[0].unsupportedReturns,queueIds)
 assert.deepEqual(queue(data,'returns',true).map(x=>x.n),queueIds)
 assert.equal(queue(data,'returns',false).length,0)
 const draft=plan(data,{...opt,pending:true})
 for(const episode of queueIds){
  const l=labels[episode]
  assert.equal(l.check?.choice,'supported')
  assert.equal(l.proposed.kind,'transfer')
  assert.match(l.proposed.instruction,/return/i)
  assert.equal(draft.items[episode].split,'omit')
  assert.throws(()=>decide({...data,episode},'keep',true))
 }
 const tampered=structuredClone(labels)
 tampered[43].flags=[]
 assert.throws(()=>validate(d,tampered),/flags/)
 const clips=unzipSync(exportSplit(data,{...opt,pending:true}))
 const included=strFromU8(clips['training/annotations.jsonl']).trim().split('\n').map(line=>JSON.parse(line))
 assert.equal(included.length,40)
 assert(!included.some(a=>queueIds.includes(a.episode_index)))
 const row=included.find(a=>a.episode_index===16)
 assert.deepEqual(row.prior_grips,{episode_index:15,events:labels[15].events})
})

test('the action validator binds each return to its own pick, including the second object',async()=>{
 const {labels}=await recording()
 const l=labels[14],e=context('',l.events,l.window,labels[13].events)
 assert.deepEqual(e.current.map(x=>x.color),['blue','red'])
 assert.equal(checkReturns(e,l.proposed),undefined)
 for(const instruction of [
  'Return the blue cube and return the red cylinder to the box.',
  'Return the blue cube and place the red cylinder in the box.',
  'Place the blue cube and the red cylinder back in the box.',
  'Place the blue cube and do not return the red cylinder to the box.',
  'Return the blue cube and the red cylinder to the box.'
 ])assert(checkReturns(e,{...l.proposed,instruction}),instruction)
 for(const displacement of ['blue','none','unobserved'])
  assert(checkReturns({...e,displacement},l.proposed))
 const events=labels[13].events.map(o=>({...o,open:o.close+4}))
 assert(checkReturns(context('',l.events,l.window,events),l.proposed))
 const twice={...e,displacement:'both',priorColors:['red','blue']}
 assert.equal(checkReturns(twice,{...l.proposed,instruction:'Return the blue cube and return the red cylinder to the box.'}),undefined)
})

test('each of the eight recovery proposals depends on an earlier grip even after confirmation',async()=>{
 const {d,labels}=await recording()
 const base=fromField(d)
 const holds=[]
 let samples=0
 for(const [i,label] of labels.entries()){
  if(!canUse(label)||label.proposed.kind!=='recovery')continue
  const w=label.window!
  const first=labels.findIndex(l=>l.episode===w.first)
  const grip=labels[first].events.find(e=>[e.color,'both'].includes(w.scene.choice)&&label.events.some(s=>s.color===e.color))!
  const pin=makeFlag(d.field,first,{reason:'object',camera:1,frame:grip.frame,comment:'',suggestion:''})
  const initial=decide({...base,episode:i},'keep',true)
  const held=decide({...initial,episode:first},'flag',false,'all',true,pin)
  assert.deepEqual(queue(held,'linked',true).map(x=>x.n),[i])
  assert.equal(queue(held,'linked',false).length,0)
  assert(!queue(held,'eligible',true).some(x=>x.n===i))
  assert(!queue(held,'unresolved',true).some(x=>x.n===i))
  assert.equal(held.checks[label.episode].accepted,label.proposed.instruction)
  assert.throws(()=>decide({...held,episode:i},'keep',true),/earlier grip/)
  assert.equal(plan(held,opt).rows,0)
  assert.throws(()=>exportSplit(held,opt),/No eligible rows/)
  assert.equal(plan(held,{...opt,semantic:false}).rows,d.field.pack.episodes[i].frames)
  for(const data of [held,restoreReview(base,JSON.stringify(reviewFile(held)))]){
   const draft=plan(data,{...opt,pending:true})
   assert.equal(draft.items[i].accepted,false)
   assert.equal(draft.items[i].rows,0)
   assert.equal(draft.items[first].rows,0)
   assert.deepEqual(draft.items[i].blockedBy,{episode:w.first,reason:'object',frame:grip.frame,camera:1})
   const reopened=decide({...data,episode:first},undefined)
   assert.equal(plan(reopened,opt).rows,d.field.pack.episodes[i].frames)
  }
  holds.push(label.episode)
  samples+=plan(initial,opt).rows
 }
 assert.deepEqual(holds,[14,16,18,28,33,35,41,46])
 assert.equal(samples,2997)
})

test('linked holds survive flag preview, lift when evidence is resolved and never imply a new confirmation',async()=>{
 const {d}=await recording()
 const base=fromField(d,16)
 const confirmed=decide(base,'keep',true)
 const link={episode:16,prior:15,confirmed:true}
 const flags=(reason:Parameters<typeof makeFlag>[2]['reason'])=>{
  const pin=makeFlag(d.field,15,{reason,camera:1,frame:337,comment:'Check the earlier wrist frame',suggestion:''})
  return exportFlags(decide({...base,episode:15},'flag',false,'all',true,pin))
 }
 for(const why of ['object','action','evidence'] as const){
  const preview=previewFlags(confirmed,flags(why))
  assert.deepEqual(preview.paused,[link])
  assert.deepEqual(preview.released,[])
  assert.equal(plan(confirmed,opt).rows,316)
  assert.equal(plan(preview.next,opt).rows,0)
  const waiting=previewFlags(base,flags(why))
  assert.deepEqual(waiting.paused,[{...link,confirmed:false}])
  assert.equal(plan(waiting.next,{...opt,pending:true}).items[16].rows,0)
  const reopened=decide({...waiting.next,episode:15},undefined)
  assert.equal(plan(reopened,opt).rows,0)
  assert.equal(plan(reopened,{...opt,pending:true}).items[16].rows,316)
  const other=decide({...preview.next,episode:14},'keep',true)
  const zip=unzipSync(exportSplit(other,opt))
  const m=JSON.parse(strFromU8(zip['manifest.json'])),review=JSON.parse(strFromU8(zip['review.json']))
  assert.equal(m.items[16].blockedBy.episode,15)
  assert.equal(m.items[16].accepted,false)
  assert.equal(review.episodes[16].accepted,confirmed.checks[16].accepted)
  assert(!strFromU8(zip['training/annotations.jsonl']).includes('"episode_index":16,'))
  const released=previewFlags(preview.next,flags('wording'))
  assert.deepEqual(released.released,[link])
  assert.equal(plan(released.next,opt).rows,316)
 }
 for(const why of ['wording','order','recovery','destination','other'] as const){
  const preview=previewFlags(confirmed,flags(why))
  assert.deepEqual(preview.paused,[])
  assert.equal(plan(preview.next,opt).rows,316)
 }
 assert.equal(plan(decide({...confirmed,episode:15},'exclude'),opt).rows,316)
 const double=previewFlags(decide(base,'exclude'),flags('evidence'))
 assert.deepEqual(double.paused,[])
 assert.throws(()=>decide({...double.next,episode:16},'keep',true),/earlier grip/)
})

test('nonsequential IDs and reordered cameras preserve the correct recovery dependency',async()=>{
 const {p,labels}=reordered('ur5',[13,14,15,16])
 const d=fieldData(p)
 validate(d,labels)
 d.field.annotations={labels,run:results.id,models:results.models.map(m=>m.model)}
 const first=decide(fromField(d,sparseId(14)),'keep',true)
 const both=decide({...first,episode:3},'keep',true)
 const flag=makeFlag(d.field,2,{reason:'action',camera:0,frame:337,comment:'',suggestion:''})
 const changed=decide({...both,episode:2},'flag',false,'all',true,flag)
 assert.deepEqual(queue(changed,'linked',true).map(x=>x.v.episodeIndex),[sparseId(16)])
 const split=plan(changed,opt)
 assert.equal(split.items[3].blockedBy?.episode,sparseId(15))
 assert.equal(split.items[3].blockedBy?.camera,0)
 assert.equal(split.rows,p.episodes[1].frames)
 const grips=gripTargets(changed,split)
 assert.deepEqual(grips.map(g=>g.episode_index),[sparseId(14),sparseId(14)])
 assert.equal(grips[1].witnesses[0].episode_index,sparseId(13))
})

test('mixed episodes use action-specific return evidence and preserve source rows',async()=>{
 const {d,labels}=await recording()
 const data=decide(fromField(d,14),'keep',true)
 const zip=unzipSync(exportSplit(data,opt))
 const grips=strFromU8(zip['training/grips.jsonl']).trim().split('\n').map(line=>JSON.parse(line))
 assert.deepEqual(grips.map(g=>[g.grip_index,g.order,g.verb,g.color,g.object,g.first,g.endExclusive]),[
  [0,0,'place','blue','cube',42,125],[1,1,'return','red','cylinder',216,312]])
 assert.deepEqual(grips[0].witnesses,[])
 assert.equal(grips[0].scene_id,null)
 assert.equal(grips[1].scene_id,labels[14].window!.scene.id)
 assert.deepEqual(grips[1].witnesses,[{episode_index:13,frame:112,wrist_id:labels[13].events.find(e=>e.frame===112)!.model.id}])
 assert.equal(grips[1].review,'confirmed')
 const raw=unzipSync(exportSplit(data,{...opt,semantic:false}))
 assert.deepEqual(zip['train.csv'],raw['train.csv'])
 assert(!('training/grips.jsonl' in raw))
})
test('a trim clips supervision to retained rows without rewriting the original evidence',async()=>{
 const {d}=await recording()
 const data=decide(fromField(d,14),'keep',true)
 const split=plan(data,opt)
 Object.assign(split.items[14],{first:167,endExclusive:246,rows:79})
 const grips=gripTargets(data,split)
 assert.deepEqual(grips.map(g=>[g.order,g.grip_index,g.first,g.endExclusive,g.close,g.open]),[[1,0,216,246,216,312]])
 assert.deepEqual(gripCounts(grips,16),{grips:1,frames:30,complete:15,returns:1,returnFrames:30,returnComplete:15})
 assert.equal(gripCounts(grips,32).complete,0)
 assert.equal(gripCounts(grips,1).complete,30)
})
test('grip targets conserve counts across the recorded partitions and all six action horizons',async()=>{
 for(const key of ['ur5','so101','d1v1'] as const){
  const {d}=await recording(key)
  const data=fromField(d)
  const grips=gripTargets(data,plan(data,{...opt,pending:true}))
  for(const split of ['train','validation']){
   const rows=grips.filter(g=>g.split===split)
   assert(rows.every((r,i)=>r.grip_index===i&&r.review==='draft'&&r.first<=r.frame&&r.frame<r.endExclusive))
   for(const k of [1,8,16,32,50,64]){
    const counts=gripCounts(rows,k)
    assert.equal(counts.complete,rows.flatMap(g=>Array.from({length:g.open-g.close},(_,j)=>g.close+j+k<=g.open)).filter(Boolean).length)
   }
  }
  if(key==='ur5')assert.deepEqual(gripCounts(grips,16),{grips:64,frames:7329,complete:6369,returns:8,returnFrames:916,returnComplete:796})
 }
})

test('camera export only reads selected files, checks every digest and stops on cancellation',async()=>{
 const {d}=await recording()
 const data=decide(fromField(d,16),'keep',true)
 const files=new Map<string,File>()
 const media={...data,field:{...d.field,files}}
 const run=(controller=new AbortController(),progress=(n:number,total:number)=>{assert(n<=total)})=>
  exportWithCameras(media,{...opt,windows:defaultWindows},'reader','forecast',controller.signal,progress)
 await assert.rejects(run(),/Camera missing/)
 const [first,last]=d.field.pack.episodes[16].cameras
 const read=(name:string)=>new File([new Uint8Array(readFileSync('public/assets/'+name))],name)
 files.set(first.file,read(first.file))
 files.set(last.file,read(first.file))
 await assert.rejects(run(),/checksum mismatch/)
 const ctl=new AbortController()
 const updates:number[]=[]
 await assert.rejects(run(ctl,done=>{updates.push(done);if(done===1)ctl.abort()}),{name:'AbortError'})
 assert.deepEqual(updates,[0,1])
 files.set(last.file,{size:81*1024*1024} as File)
 await assert.rejects(run(),/exceed 80 MiB/)
 files.set(last.file,read(last.file))
 const zip=unzipSync(await run())
 const plain=unzipSync(exportSplit(data,{...opt,windows:defaultWindows},'reader','forecast'))
 for(const name of Object.keys(plain))if(name!=='manifest.json'&&name!=='RGB.md')assert.deepEqual(zip[name],plain[name])
 assert.deepEqual(Object.keys(zip).filter(n=>n.endsWith('.mp4')),['cameras/'+first.file,'cameras/'+last.file])
 assert(!strFromU8(zip['RGB.md']).includes('allow_draft=True'))
})
