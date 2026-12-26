import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {strToU8,strFromU8,unzipSync,zipSync} from 'fflate'
import {checkReceipt,checkSplit,maxSplitBytes,splitImpact} from '../src/checkSplit.ts'
import {decide,fromField,reviewFile,type Dataset} from '../src/desk.ts'
import {makeFlag} from '../src/labelFlags.ts'
import {fieldData,type Key} from '../src/field.ts'
import {attach} from '../src/mining.ts'
import {exportSplit,exportWithCameras,plan} from '../src/training.ts'

const reader=readFileSync('scripts/semantic/read_training.py','utf8')
const forecast=readFileSync('scripts/semantic/forecast.py','utf8')
const sha=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex')
const options={semantic:true,trim:false,pending:false,windows:{history:2,horizon:16}}
async function recording(key:Key='ur5',labels=true){
 const raw=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(raw.toString()),key)
 if(labels)await attach(d,new Uint8Array(raw).buffer,key)
 return fromField(d)
}
const confirm=(data:Dataset,episode:number)=>decide({...data,episode},'keep',true)
const dispute=(data:Dataset)=>decide({...data,episode:15},'flag',false,'all',true,makeFlag(data.field!,15,{
 reason:'object',frame:337,camera:1,suggestion:'',comment:'Operator comment'
}))
const verify=(data:Dataset,bytes:Uint8Array)=>checkSplit(data,new Blob([new Uint8Array(bytes)]),reader,forecast)
const rezip=(files:Record<string,Uint8Array>)=>zipSync(files,{level:4,mtime:new Date(2020,0,1)})

test('an earlier ZIP reproduces precisely and an independent current dispute removes validation',async()=>{
 const d=await recording()
 const approved=confirm(confirm(confirm(d,14),16),18)
 const active=dispute(approved)
 active.checks[15].note='Reviewer note'
 const prior=JSON.stringify(reviewFile(active),null,2)
 const bytes=exportSplit(approved,options,reader,forecast)
 const proof=await verify(active,bytes)
 assert.equal(proof.sha256,sha(bytes))
 assert.equal(proof.manifestSha256,sha(unzipSync(bytes)['manifest.json']))
 assert.deepEqual(splitImpact(approved,proof).rows,[])
 const diff=splitImpact(active,proof)
 assert.deepEqual(diff.before,{train:729,validation:316,rows:1045,pending:0})
 assert.deepEqual(diff.after,{train:729,validation:0,rows:729,pending:0})
 assert.deepEqual(diff.rows.map(x=>[x.episode,x.kind]),[[16,'withdraw'],[15,'review']])
 assert.equal(diff.rows[0].blockedBy?.frame,337)
 assert.equal(diff.summary.withdraw,316)
 assert.equal(diff.after.rows,plan(active,options).rows)
 const receipt=await checkReceipt(active,proof)
 assert.equal(receipt.currentReviewSha256,sha(prior))
 assert.equal(receipt.archive.reviewSha256,sha(JSON.stringify(reviewFile(approved),null,2)))
 assert.doesNotMatch(JSON.stringify(receipt),/Operator comment|Reviewer note|Return the blue|\.mp4/)
 assert.equal(JSON.stringify(reviewFile(active),null,2),prior)
 assert.equal(splitImpact(d,proof).after.rows,0)
 assert.equal(splitImpact(d,proof).summary.withdraw,1045)
 const reverse=splitImpact(approved,await verify(active,exportSplit(active,options,reader,forecast)))
 assert.equal(reverse.summary.add,316)
})

test('counts preserve draft to confirmed and confirmed to draft transitions, even without a row change',async()=>{
 const d=await recording()
 const opts={...options,pending:true,trim:true,windows:{history:4,horizon:32}}
 const a=confirm(d,16)
 const prior=await verify(a,exportSplit(d,opts,reader,forecast))
 const diff=splitImpact(a,prior)
 assert.equal(diff.summary.approve,plan(a,opts).items[16].rows)
 assert.equal(diff.before.rows,diff.after.rows)
 const reverse=splitImpact(d,await verify(d,exportSplit(a,opts,reader,forecast)))
 assert.equal(reverse.summary.downgrade,diff.summary.approve)
 assert.equal(reverse.rows[0].current,'Draft')
 const file=exportSplit(d,{...options,pending:true,windows:undefined},reader,forecast)
 const proof=await verify(a,file)
 assert.equal(proof.files,11)
 assert.equal(splitImpact(dispute(d),proof).summary.withdraw,745)
})

test('raw motion exports stay verifiable across optional label attachment and separate note-only edits',async()=>{
 const original=await recording('so101',false)
 const kept=decide(original,'keep')
 const file=exportSplit(kept,{semantic:false,trim:false,pending:false},reader,forecast)
 const proof=await verify(kept,file)
 assert.equal(proof.files,4)
 assert.equal(splitImpact(kept,proof).runAdded,false)
 const current=decide(await recording('so101'),'keep')
 current.checks[0].note='Updated'
 const now=splitImpact(current,await verify(current,file))
 assert.equal(now.runAdded,true)
 assert.equal(now.rows[0].kind,'review')
 assert.deepEqual(now.before,now.after)
 assert.deepEqual(now.summary,{withdraw:0,add:0,downgrade:0,approve:0})
})

test('data, NPZs, helper scripts, headers and directory records must reproduce from the recording',async()=>{
 const d=confirm(await recording(),16)
 const bytes=exportSplit(d,options,reader,forecast)
 const files=unzipSync(bytes)
 for(const name of ['train.csv','training/validation.csv','training/validation.npz','forecast.py','read_training.py','training/grips.jsonl']){
  const changed=files[name].slice()
  changed[changed.length-1]^=1
  await assert.rejects(verify(d,rezip({...files,[name]:changed})),/differs/)
 }
 const foreign=await recording('so101')
 await assert.rejects(verify(foreign,bytes),/does not match/)
 const different=bytes.slice()
 different[different.length-1]^=1
 await assert.rejects(verify(d,different),/differs/)
 await assert.rejects(verify(d,bytes.slice(0,bytes.length-22)),/differs/)
 await assert.rejects(verify(d,rezip({...files,'note.txt':strToU8('not from the exporter')})),/differs/)
 const review=JSON.parse(strFromU8(files['review.json']))
 review.episodes[16].accepted='unverified'
 await assert.rejects(verify(d,rezip({...files,'review.json':strToU8(JSON.stringify(review))})),/does not match/)
})

test('the checker reads bounded settings only and rejects incomplete archives and unsupported dimensions',async()=>{
 const d=confirm(await recording(),16)
 const raw=exportSplit(d,options,reader,forecast)
 const files=unzipSync(raw)
 await assert.rejects(verify(d,raw.slice(0,40)),/original ZIP/)
 await assert.rejects(checkSplit(d,{size:maxSplitBytes+1} as Blob,reader,forecast),/128 MiB/)
 const m=JSON.parse(strFromU8(files['manifest.json']))
 for(const options of [{pending:1,trim:false},{...m.options,windows:{history:0,horizon:4}},{...m.options,windows:{history:1,horizon:65}},{...m.options,other:true}]){
  const edited=rezip({...files,'manifest.json':strToU8(JSON.stringify({...m,options}))})
  await assert.rejects(verify(d,edited),/original ZIP/)
 }
 const pos=Buffer.from(raw).indexOf(Buffer.from('review.json'))-30
 assert(pos>0)
 for(const size of [1,10*1024*1024]){
  const truncated=raw.slice()
  new DataView(truncated.buffer).setUint32(pos+22,size,true)
  await assert.rejects(verify(d,truncated),/review.json|original ZIP/)
 }
})

test('embedded clips must match the source digest before they are accepted, with no fetch',async()=>{
 const d=confirm(await recording(),16)
 const cameras=d.field!.pack.episodes[16].cameras
 const files=new Map(cameras.map(c=>[c.file,new File([new Uint8Array(readFileSync('public/assets/'+c.file))],c.file)]))
 const file=await exportWithCameras({...d,field:{...d.field!,files}},options,reader,forecast,new AbortController().signal,()=>{})
 const proof=await verify(d,file)
 assert.equal(proof.clips,2)
 assert.equal(proof.files,18)
 const changed=file.slice()
 changed[900]^=1
 await assert.rejects(verify(d,changed),/Camera checksum mismatch/)
})
