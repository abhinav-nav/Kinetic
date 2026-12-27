import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {inventory,cameraPlan,commands} from '../src/snapshot.ts'
import {recordings,batches,indexFiles,selectBatch} from '../src/recordingBatches.ts'
import {checkInput} from '../src/prepareWire.ts'
import {selection} from '../src/prepareClient.ts'
import {digest} from '../src/fileDigest.ts'

function file(path:string,body='bytes'){
 const f=new File([body],path.split('/').at(-1)!)
 Object.defineProperty(f,'webkitRelativePath',{value:'lab/'+path})
 return f
}
const features={action:{shape:[1]},'observation.state':{shape:[1]},'images.wrist':{dtype:'video'}}
function info(v3=false){
 return file('meta/info.json',JSON.stringify({features,robot_type:'arm',fps:30,total_frames:35000,
  total_episodes:4,chunks_size:10,codebase_version:v3?'v3.0':'v2.1'}))
}
const tags=[{episode_index:3,source:'7'},{episode_index:18,source:'7'}]
const entries=[[3,10000],[7,10000],[18,10000],[25,5000]]
function old(){
 const index=file('meta/episodes.jsonl',[...entries].reverse().map(([episode_index,length])=>JSON.stringify({episode_index,length})).join('\n'))
 return [info(),index,file('meta/segment_tags.json',JSON.stringify(tags)),...entries.flatMap(([id])=>{
  const chunk='chunk-00'+Math.floor(id/10),ep='episode_'+String(id).padStart(6,'0')
  return [file('data/'+chunk+'/'+ep+'.parquet'),file('videos/'+chunk+'/images.wrist/'+ep+'.mp4')]
 })]
}

test('a 35k-row v2.1 snapshot keeps nonadjacent tagged cuts together and sends only selected tables and cameras',async()=>{
 const files=old(),source=await inventory(files)
 assert.match(cameraPlan(source,['wrist']).issue,/25,000/)
 const groups=await recordings(files,source)
 assert.deepEqual(groups.map(g=>g.map(e=>e.id)),[[3,18],[7],[25]])
 const pages=batches(groups,10)
 assert.deepEqual(pages.map(p=>[p.groups,p.rows]),[[1,20000],[2,15000]])
 const batch=selectBatch(files,source,pages[0])
 assert.deepEqual(batch.batch?.ids,[3,18])
 assert.equal(batch.tables,2)
 const {views,issue}=cameraPlan(batch,['wrist'])
 assert.equal(issue,'')
 const plan=selection(files,batch,views)
 assert.equal(plan.header.files.length,7)
 assert.deepEqual(plan.header.episodes,[3,18])
 assert.doesNotMatch(JSON.stringify(plan.header.files),/000007|000025/)
 assert.match(commands(batch,['wrist'],'','','',true).prepare,/--episodes=3,18$/)
 assert.equal(batches(groups,1).length,3)
 const changed=files.filter(f=>!f.name.endsWith('000003.parquet'))
 assert.match(cameraPlan(selectBatch(changed,source,pages[0]),['wrist']).issue,/tables/)
 assert.equal(cameraPlan(selectBatch(changed,source,pages[1]),['wrist']).issue,'')
})

test('v3 catalog matches exact metadata, counts shared camera files once and keeps source tables for validation',async()=>{
 const files=[info(true),file('meta/episodes/chunk-000/file-001.parquet','second'),
  file('meta/episodes/chunk-000/file-000.parquet','first'),file('data/chunk-000/file-000.parquet'),
  file('data/chunk-001/file-010.parquet'),file('videos/images.wrist/chunk-002/file-005.mp4')]
 const s=await inventory(files)
 const idx=indexFiles(files,s)
 assert.deepEqual(idx.map(f=>f.name),['info.json','file-000.parquet','file-001.parquet'])
 const hashes=await Promise.all(idx.map(async f=>digest(await f.arrayBuffer())))
 const items=entries.map(([id,n],i)=>[id,n,2,i<2?5:7])
 const raw={version:1,hashes,items}
 const pages=batches(await recordings(files,s,raw),2)
 const batch=selectBatch(files,s,pages[0])
 assert.equal(batch.views[0].files,1)
 assert.equal(batch.views[0].missing,0)
 const plan=selection(files,batch,batch.views)
 assert.equal(plan.header.files.length,6)
 assert.deepEqual(plan.header.episodes,[3,7])
 assert.equal(selectBatch(files,s,pages[1]).views[0].missing,1)
 for(const change of [{hashes:hashes.slice().reverse()},{version:2},{items:items.slice(1)},
  {items:[...items.slice(0,3),[25,4999,2,7]]},{items:[...items.slice(0,3),[25,5000,2,'../']]},
  {items:[...items].reverse()}])await assert.rejects(recordings(files,s,{...raw,...change}),/does not match/)
})

test('group limits never discard an indivisible source or allow hidden duplicate tags',async()=>{
 const files=old(),s=await inventory(files)
 const all=await recordings(files,s)
 all[0][0].rows=25001
 const pages=batches(all,25)
 assert.match(cameraPlan(selectBatch(files,s,pages[0]),['wrist']).issue,/alone exceeds/)
 assert.equal(pages[1].cuts.length,2)
 assert.equal(batches(Array.from({length:501},(_,id)=>[{...all[1][0],id,rows:1}]),501).length,2)
 for(const bad of [[...tags,tags[0]],[{episode_index:0}],[{episode_index:3,source:' '}]]){
  files[2]=file('meta/segment_tags.json',JSON.stringify(bad))
  await assert.rejects(recordings(files,s),/segment_tags/)
 }
})

test('the local catalog request accepts only v3 metadata, and preparation requires bounded sorted IDs',async()=>{
 const files=['meta/info.json','meta/episodes/chunk-000/file-012.parquet'].map(name=>({name,size:1}))
 const raw={version:1,catalog:true,format:'v3.0',cameras:['wrist'],files}
 assert.equal(checkInput(raw).bytes,2)
 for(const name of ['data/chunk-000/file-001.parquet','videos/images.wrist/chunk-000/file-001.mp4','meta/segment_tags.json'])
  assert.throws(()=>checkInput({...raw,files:[...files,{name,size:1}]}))
 for(const change of [{episodes:[7]},{catalog:false},{format:'v2.1'},{files:files.slice(1)},
  {files:[files[0],{...files[1],size:64*1024*1024}]}])assert.throws(()=>checkInput({...raw,...change}))
 const full=old(),s=await inventory(full)
 const {header}=selection(full,s,s.views)
 for(const episodes of [[],[3,3],[18,7],[12.5],[-1],[2**31],['3'],Array.from({length:501},(_,i)=>i)])
  assert.throws(()=>checkInput({...header,episodes}))
})
