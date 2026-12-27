import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {fieldData} from '../src/field.ts'
import {fromField,decide} from '../src/desk.ts'
import {attach} from '../src/mining.ts'
import {makeFlag} from '../src/labelFlags.ts'
import {splitStart} from '../src/splitStart.ts'
import {plan} from '../src/training.ts'
import {reordered,sparseId} from './robotics/relayout.ts'

const options={pending:false,trim:false,semantic:true}
async function examples(key:'ur5'|'so101'='ur5'){
 const raw=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(raw.toString()),key)
 await attach(d,new Uint8Array(raw).buffer,key)
 return fromField(d,key==='ur5'?16:0)
}

test('the first split previews the exact draft without editing the actual selection or recorded decisions',async()=>{
 const data=await examples()
 const first=splitStart(data,options)
 assert(first.preview)
 assert.deepEqual(first.counts,plan(data,{...options,pending:true}))
 assert.equal(first.ready,40)
 assert.equal(first.omitted.length,13)
 assert(first.omitted.every(item=>item.state==='withheld'))
 const held=first.explain(first.omitted.find(item=>item.id===20)!)
 assert.match(held.reason,/Unsupported return wording/)
 assert.equal(held.selected.frame,153)
 assert.equal(first.counts.rows,16573)
 assert.deepEqual(first.next,{n:16,episode:16,split:'validation',frame:155,camera:1,state:'ready',semantic:true})
 assert.equal(plan(data,options).rows,0)
 assert.equal(Object.keys(data.checks).length,0)
 const selected=splitStart(data,{...options,pending:true})
 assert(!selected.preview)
 assert.deepEqual(selected.counts,first.counts)
})

test('after the first decision the next review covers the empty partition even when a motion keep needs a label',async()=>{
 const data=await examples()
 const reviewed=decide(data,'keep',true)
 const addTrain=splitStart({...reviewed,episode:15},options)
 assert(!addTrain.preview)
 assert.equal(addTrain.counts.rows,316)
 assert.equal(addTrain.next?.split,'train')
 assert.equal(addTrain.next?.frame,234)
 const unlabelled=decide(data,'keep')
 const needsReview=splitStart({...unlabelled,episode:16},options)
 assert.equal(needsReview.counts.pending,39)
 assert.equal(needsReview.counts.items[16].split,'omit')
 assert.equal(needsReview.next?.episode,16)
 assert.equal(needsReview.ready,40)
 assert.match(needsReview.explain(needsReview.omitted.find(item=>item.id===16)!).reason,/Motion kept/)
 const one=decide({...unlabelled,episode:14},'keep',true)
 const addValidation=splitStart({...one,episode:16},options)
 assert.equal(addValidation.next?.split,'validation')
 assert.equal(addValidation.next?.episode,16)
})

test('flagged evidence in a one-recording project opens its original pin while the dependent recovery stays out',()=>{
 const {p,labels}=reordered('ur5',[15,16])
 const d=fieldData(p)
 d.field.annotations={run:'local',models:[],labels}
 const data=fromField(d,sparseId(15))
 const flag=makeFlag(data.field!,0,{reason:'evidence',frame:122,camera:0,suggestion:'',comment:''})
 const both=splitStart(data,options)
 assert.equal(both.counts.rows,745)
 assert.equal(both.counts.groups,1)
 assert.equal(both.counts.validation,0)
 const paused=splitStart(decide(data,'flag',false,'all',true,flag),options)
 assert.equal(paused.ready,0)
 assert.equal(paused.omitted.length,2)
 const linked=paused.explain(paused.omitted.find(item=>item.state==='linked')!)
 assert.match(linked.reason,/flagged grip/)
 assert.deepEqual(linked.selected,paused.next)
 assert.equal(paused.counts.rows,0)
 assert(!paused.preview)
 assert.deepEqual(paused.next,{n:0,episode:sparseId(15),split:'train',frame:122,camera:0,state:'flagged',semantic:true})
})

test('trim, raw motion and exclusions always use the corresponding export rules',async()=>{
 const data=await examples('so101')
 const excluded=decide(data,'exclude')
 const raw={...options,semantic:false,trim:true}
 const first=splitStart(excluded,raw)
 assert(first.preview)
 assert(first.counts.removed>0)
 assert.deepEqual(first.counts,plan(excluded,{...raw,pending:true}))
 assert.equal(first.counts.items[0].rows,0)
 assert(!first.next?.semantic)
 assert.equal(first.next?.frame,0)
 const none=splitStart({...data,checks:Object.fromEntries(data.report.episodes.map(e=>[e.episodeIndex,{decision:'exclude'}]))},options)
 assert.equal(none.next?.state,'excluded')
 assert.equal(none.counts.rows,0)
 assert(!none.preview)
})
