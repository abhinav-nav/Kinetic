import test,{beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {IDBFactory} from 'fake-indexeddb'
import {counts,reviewWork,labelPin} from '../src/reviewQueue.ts'
import {dataset,decide,fromField,queue,reviewFile} from '../src/desk.ts'
import {fieldData,importFolder,type Key} from '../src/field.ts'
import {makeFlag} from '../src/labelFlags.ts'
import {listProjects,saveProject,loadProject} from '../src/projects.ts'
import {attach} from '../src/mining.ts'
import {plan} from '../src/training.ts'
import {reordered,sparseId} from './robotics/relayout.ts'
import saved from '../src/mined.json'
import {hash} from '../scripts/semantic/gateway.ts'

beforeEach(()=>{globalThis.indexedDB=new IDBFactory()})
const split={semantic:true,pending:false,trim:false}

async function real(key:Key='ur5'){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(bytes.toString('utf8')),key)
 await attach(d,new Uint8Array(bytes).buffer,key)
 return fromField(d)
}
async function localPair(){
 const {p,labels}=reordered('ur5',[15,16])
 const manifest=JSON.stringify(p)
 const body={version:'kinetic.folder.v1',source:hash(manifest),models:saved.models.map(m=>m.model),labels}
 const files=[new File([manifest],'field-local.json'),new File([JSON.stringify({run:hash(JSON.stringify(body)),...body})],'kinetic-labels.json')]
 for(const ep of p.episodes)for(const cam of ep.cameras)files.push(new File([readFileSync('public/assets/'+cam.file)],cam.file))
 return fromField(await importFolder(files),sparseId(16))
}

test('every real episode has one next action and the ready queue exactly matches retained row counts',async()=>{
 let sum=0
 for(const [key,ready,withheld,rows] of [['ur5',40,13,16573],['so101',50,0,19178],['d1v1',49,1,21162]] as const){
  let data=await real(key)
  const before=counts(reviewWork(data,true))
  assert.deepEqual([before.ready,before.readyRows,before.withheld,before.attention],[ready,rows,withheld,withheld])
  assert.equal(queue(data,'pending',true).length,ready+withheld)
  const list=queue(data,'ready',true)
  if(key==='ur5'){
   assert.deepEqual(list.slice(0,8).map(e=>e.n),[14,16,18,28,33,35,41,46])
   assert.deepEqual(labelPin(data,14),{frame:234,camera:1})
  }
  data={...data,episode:list[0].n}
  for(const entry of list){
   assert.equal(data.episode,entry.n)
   data=decide(data,'keep',true,'ready',true)
  }
  const after=counts(reviewWork(data,true)),result=plan(data,split)
  assert.equal(after.ready,0)
  assert.equal(after.finished,ready)
  assert.equal(after.keptRows,result.rows)
  assert.equal(result.rows,rows)
  assert.equal(after.attention,withheld)
  assert.equal(queue(data,'pending',true).length,withheld)
  sum+=after.keptRows
 }
 assert.equal(sum,56913)
})

test('a motion-only decision still needs label review, and a completed exclusion is out of every active queue',async()=>{
 const source=await real()
 const data=decide({...source,episode:16},'keep')
 assert.equal(counts(reviewWork(data,true)).ready,40)
 assert.equal(counts(reviewWork(data,false)).ready,52)
 const removed=decide({...data,episode:16},'exclude',false,'ready',true)
 assert.equal(removed.episode,18)
 assert(!queue(removed,'ready',true).some(x=>x.n===16))
 const withheld=decide({...removed,episode:43},'exclude',false,'attention',true)
 assert.equal(counts(reviewWork(withheld,true)).withheld,12)
 assert.equal(counts(reviewWork(withheld,true)).excluded,2)
 assert(!queue(withheld,'attention',true).some(x=>x.n===43))
 assert.equal(queue(withheld,'unresolved',true).length,13)
})

test('the source flag leads, a related confirmation pauses and both the saved card and split recover together',async()=>{
 const data=await localPair()
 const confirmed=decide(data,'keep',true)
 const flag=makeFlag(data.field!,0,{frame:337,camera:0,reason:'object',comment:'Check blue',suggestion:''})
 const blocked=decide({...confirmed,episode:0},'flag',false,'all',true,flag)
 const work=reviewWork(blocked,true)
 assert.deepEqual(work.map(w=>w.state),['flagged','linked'])
 assert.deepEqual(work[0].blocks,{id:sparseId(16),rows:316})
 assert.equal(work[1].waitingFor,sparseId(15))
 assert.equal(work[1].paused,true)
 assert.deepEqual(labelPin(blocked,0),{camera:0,frame:337})
 assert.deepEqual(labelPin(blocked,1),{camera:0,frame:155})
 assert.equal(plan(blocked,split).rows,0)
 const handle=await saveProject(blocked,true,'Recheck')
 const [card]=await listProjects()
 assert.equal(card.confirmed,0)
 assert.equal(card.work!.linkedRows,316)
 assert.equal(card.work!.paused,1)
 assert.equal(card.work!.finished,0)
 assert.equal((await loadProject(handle.id,'linked')).episode,1)
 const reopened=await loadProject(handle.id,'attention')
 assert.equal(reopened.episode,0)
 assert.deepEqual(reviewFile(reopened),reviewFile(blocked))
 const released=decide(reopened,undefined,false,'attention',true)
 assert.equal(plan(released,split).rows,316)
 await saveProject(released,true)
 const [next]=await listProjects()
 assert.equal(next.confirmed,1)
 assert.equal(next.work!.keptRows,316)
 assert.equal(next.work!.paused,0)
 assert.equal(next.work!.linked,0)
 assert.equal(next.work!.ready,1)
})

test('v1 summaries upgrade on a verified reopen without changing timestamps, version, saved position or review',async()=>{
 const data=await localPair()
 const h=await saveProject({...data,episode:0},false,'V1')
 const [card]=await listProjects()
 await new Promise<void>((resolve,reject)=>{
  const request=indexedDB.open('kinetic-projects')
  request.onsuccess=()=>{
   const tx=request.result.transaction('cards','readwrite')
   const {work,...prior}=card
   tx.objectStore('cards').put({...prior,confirmed:99},h.id)
   tx.oncomplete=()=>{request.result.close();resolve()}
   tx.onabort=()=>reject(tx.error)
  }
 })
 assert.equal((await listProjects())[0].work,undefined)
 const restored=await loadProject(h.id,'ready')
 assert.equal(restored.episode,1)
 assert.equal((await loadProject(h.id,'ready',{resume:true})).episode,0)
 assert.equal((await loadProject(h.id,'ready',{motion:true})).episode,0)
 assert.deepEqual(reviewFile(restored),reviewFile(data))
 assert.deepEqual((await listProjects())[0],card)
})

test('an integrity hold prioritizes inspection without inventing a label or suggesting a keep',()=>{
 const data=dataset()
 const hold=reviewWork(data,false).find(x=>x.state==='integrity')!
 assert(hold)
 assert.equal(hold.stage,'attention')
 assert.equal(labelPin(data,hold.n),undefined)
 assert(!queue(data,'ready',false).some(row=>row.n===hold.n))
 const next=decide({...data,episode:hold.n},'exclude',false,'attention',false)
 assert(queue(next,'finished',false).some(row=>row.n===hold.n))
 assert(!queue(next,'attention',false).some(row=>row.n===hold.n))
})
