import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {strFromU8,unzipSync} from 'fflate'
import {decide,fromField,localLog,reviewFile,restoreReview,type Dataset} from '../src/desk.ts'
import {fieldData} from '../src/field.ts'
import {attach} from '../src/mining.ts'
import {makeFlag,type FlagReason} from '../src/labelFlags.ts'
import {compareReviews,previewMerge} from '../src/reviewMerge.ts'
import {exportSplit,plan} from '../src/training.ts'
import {sparseId,writeFixture} from './robotics/relayout.ts'
import {prepareFolder} from '../scripts/semantic/folder.ts'
import {importLabels} from '../src/sidecar.ts'

async function recording(){
 const bytes=readFileSync('public/assets/field-ur5.json')
 const data=fieldData(JSON.parse(bytes.toString()),'ur5')
 await attach(data,new Uint8Array(bytes).buffer,'ur5')
 return fromField(data,16)
}
const opt={trim:false,pending:false,semantic:true}
const confirm=(d:Dataset,n:number)=>decide({...d,episode:n},'keep',true)
const exclude=(d:Dataset,n:number)=>decide({...d,episode:n},'exclude')
function flag(d:Dataset,n:number,reason:FlagReason='object',frame=337,comment='',camera=1){
 return decide({...d,episode:n},'flag',false,'all',true,makeFlag(d.field!,n,{reason,frame,camera,comment,suggestion:''}))
}
const compare=(a:Dataset,b:Dataset)=>compareReviews(a,restoreReview(a,JSON.stringify(reviewFile(b))))

test('an incoming partial review only contributes new work and keeps the selected episode',async()=>{
 const base=await recording()
 const a=confirm(exclude(base,18),16),b=confirm(base,14)
 a.checks[16].note='Watch the return'
 b.checks[18]={note:'Look at the earlier frame'}
 const prior=JSON.stringify(reviewFile(a))
 const diff=compare(a,b)
 assert.deepEqual(diff.rows.map(r=>[r.id,r.decision,r.note]),[[14,'add',undefined],[18,undefined,'add']])
 const preview=previewMerge(diff,{})
 const merged=preview.next!
 assert.equal(merged.episode,a.episode)
 assert.equal(merged.checks[18].decision,'exclude')
 assert.equal(merged.checks[18].note,b.checks[18].note)
 assert.deepEqual(merged.checks[16],a.checks[16])
 assert.equal(preview.before.keptRows,316)
 assert.equal(preview.after.keptRows,655)
 assert.equal(plan(merged,opt).rows,655)
 assert.equal(JSON.stringify(reviewFile(a)),prior)
 assert.equal(compare(merged,b).rows.length,0)
 assert.equal(compare(merged,b).unchanged,2)
 assert.equal(previewMerge(diff,{14:{decision:'current'},18:{note:'current'}}).next,undefined)
 assert.equal(previewMerge(compare(a,base),{}).next,undefined)
})
test('different decisions and notes require independent choices without mixing flag or label evidence',async()=>{
 const d=await recording(),a=confirm(d,16),b=flag(confirm(d,14),16,'order',155)
 a.checks[16].note='Current message'
 b.checks[16].note='Incoming message'
 const diff=compare(a,b)
 assert.deepEqual(diff.rows.map(r=>r.id),[16,14])
 assert.equal(diff.conflicts,1)
 assert.equal(previewMerge(diff,{}).next,undefined)
 assert.equal(previewMerge(diff,{16:{note:'both'}}).next,undefined)
 assert.equal(previewMerge(diff,{16:{decision:'file'}}).next,undefined)
 const merged=previewMerge(diff,{16:{decision:'file',note:'both'}}).next!
 assert.equal(merged.checks[16].accepted,undefined)
 assert.deepEqual(merged.checks[16].flag,b.checks[16].flag)
 assert.equal(merged.checks[16].note,'Current message\nIncoming message')
 assert.equal(compare(merged,b).rows.length,0)
 const copy=restoreReview(d,JSON.stringify(reviewFile(merged)))
 assert.equal(plan(copy,{...opt,pending:true}).items[16].rows,0)
 const keep=previewMerge(diff,{16:{decision:'current',note:'file'}}).next!
 assert.equal(keep.checks[16].note,'Incoming message')
 assert.equal(keep.checks[16].accepted,a.checks[16].accepted)
 assert(!keep.checks[16].flag)
})
test('motion keeps never erase confirmations, upgrades appear as visible additions',async()=>{
 const d=await recording(),motion=decide(d,'keep'),label=confirm(d,16)
 assert.equal(compare(label,motion).rows.length,0)
 const diff=compare(motion,label)
 assert.equal(diff.rows[0].decision,'add')
 assert.equal(previewMerge(diff,{}).after.keptRows,316)
 assert.equal(previewMerge(diff,{16:{decision:'current'}}).next,undefined)
 assert.equal(compare(label,exclude(d,16)).conflicts,1)
})
test('every pin, camera, reason and comment matters and a flag can pause or restore 316 recovery rows',async()=>{
 const d=await recording(),a=confirm(d,16),b=flag(d,15)
 assert.equal(compare(b,b).unchanged,1)
 for(const other of [flag(d,15,'order'),flag(d,15,'object',338),flag(d,15,'object',337,'Message'),flag(d,15,'object',337,'',0)]){
  assert.equal(compare(b,other).conflicts,1)
 }
 for(const diff of [compare(a,b),compare(b,a)]){
  const result=previewMerge(diff,{})
  assert.deepEqual(result.holds,[{id:16,source:15,held:true,confirmed:true,rows:316}])
  assert.equal(result.after.keptRows,0)
  const next=result.next!
  assert(next.checks[16].accepted)
  const zip=unzipSync(exportSplit(next,{...opt,pending:true}))
  const item=JSON.parse(strFromU8(zip['manifest.json'])).items[16]
  assert.equal(item.split,'omit')
  assert.equal(item.blockedBy.episode,15)
  const change=compare(next,flag(d,15,'wording'))
  assert.equal(previewMerge(change,{}).next,undefined)
  assert.equal(previewMerge(change,{15:{decision:'current'}}).next,undefined)
  const lifted=previewMerge(change,{15:{decision:'file'}})
  assert.deepEqual(lifted.holds,[{id:16,source:15,held:false,confirmed:true,rows:316}])
  assert.equal(lifted.after.keptRows,316)
  assert.equal(plan(lifted.next!,opt).rows,316)
 }
})
test('local log note choices respect the exact text limit and the recording hash',async()=>{
 const log=(x:number)=>new File([Array.from({length:10},(_,i)=>JSON.stringify({
   episode_index:7001,frame_index:i,timestamp:i/30,action:[.2*i,x]
 })).join('\n')],'motion.jsonl')
 const d=await localLog(log(1)),a=decide(d,'keep'),b=exclude(d,0)
 a.checks[7001].note='a'.repeat(300)
 b.checks[7001].note='b'.repeat(299)
 const both=previewMerge(compare(a,b),{7001:{decision:'current',note:'both'}})
 assert.equal(both.next!.checks[7001].note!.length,600)
 assert.equal(both.after.keptRows,10)
 b.checks[7001].note+='b'
 const diff=compare(a,b)
 assert.equal(diff.rows[0].both,undefined)
 assert.equal(previewMerge(diff,{7001:{decision:'file',note:'both'}}).next,undefined)
 assert.equal(previewMerge(diff,{7001:{decision:'file',note:'current'}}).after.keptRows,0)
 const changed=await localLog(log(2))
 assert.throws(()=>compare(changed,b))
 assert.throws(()=>compareReviews(changed,b))
})
test('sparse prepared IDs preserve confirmation, run and earlier evidence through a merge',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'kinetic-reviews-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 writeFixture(dir,'ur5',[15,16],'local').attach()
 const {data,bytes}=prepareFolder(dir)
 await importLabels(data,new Uint8Array(bytes).buffer,new File([new Uint8Array(readFileSync(join(dir,'kinetic-labels.json')))],'kinetic-labels.json'))
 const d=fromField(data),a=confirm(d,1),b=flag(d,0,'object',337,'',0)
 const merged=previewMerge(compare(a,b),{})
 assert.equal(merged.next!.checks[sparseId(15)].flag!.view,'wrist')
 assert.equal(merged.next!.checks[sparseId(16)].accepted,a.checks[sparseId(16)].accepted)
 assert.equal(merged.holds[0].source,sparseId(15))
 const file=reviewFile(exclude(d,0))
 assert.throws(()=>restoreReview(a,JSON.stringify({...file,semanticRun:'other'})))
 assert.throws(()=>restoreReview(a,JSON.stringify({...file,fieldSha256:'other'})))
 assert.throws(()=>restoreReview(a,JSON.stringify({...file,episodes:file.episodes.reverse()})))
})
