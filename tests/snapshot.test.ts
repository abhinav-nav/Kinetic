import {test} from 'node:test'
import assert from 'node:assert/strict'
import {inventory,hasSnapshot,cameraPlan,commands} from '../src/snapshot.ts'

function file(path:string,body='payload',folder='arm-01'){
 const f=new File([body],path.split('/').at(-1)!)
 Object.defineProperty(f,'webkitRelativePath',{value:folder+'/'+path})
 return f
}
function fixture(v2=false){
 const joint={shape:[6],names:['shoulder_pan.pos','shoulder_lift.pos','elbow_flex.pos','wrist_flex.pos','wrist_roll.pos','gripper.pos']}
 const info={robot_type:'so_follower',codebase_version:v2?'v2.1':'v3.0',total_frames:22,total_episodes:2,fps:30,chunks_size:10,
  features:{action:joint,'observation.state':joint,'images.front':{dtype:'video'},'images.wrist':{dtype:'video'}}}
 const data=[file('meta/info.json',JSON.stringify(info)),file('data/chunk-000/file-000.parquet')]
 return v2?[...data,file('meta/episodes.jsonl',[2,19].map(episode_index=>JSON.stringify({episode_index,length:11})).join('\n')),
  file('videos/chunk-000/images.wrist/episode_000002.mp4'),file('videos/chunk-001/images.wrist/episode_000019.mp4'),
  file('videos/chunk-000/images.front/episode_000002.mp4'),file('videos/chunk-001/images.front/episode_000018.mp4')]:
  [...data,file('meta/episodes/chunk-000/file-000.parquet'),file('videos/images.front/chunk-000/file-000.mp4',''),
  file('videos/images.wrist/chunk-001/file-001.mp4'),file('videos/images.wrist/chunk-000/file-000.mp4')]
}

test('v3 counts non-empty candidates, leaves shard coverage unverified and requires explicit camera selection',async()=>{
 const data=fixture()
 assert(hasSnapshot(data))
 const source=await inventory(data)
 assert.deepEqual(source.views.map(v=>[v.role,v.files,v.missing]),[['front',0,undefined],['wrist',2,undefined]])
 assert.equal(source.views[1].first!.name,'file-000.mp4')
 assert.match(cameraPlan(source,['front','wrist']).issue,/front/)
 assert.match(cameraPlan(source,[]).issue,/at least one/)
 const wrist=cameraPlan(source,['wrist'])
 assert(!wrist.issue&&wrist.calibrated)
 assert.equal(wrist.clips,2)
 assert(!cameraPlan({...source,fps:24},['wrist']).calibrated)
 assert(!cameraPlan({...source,actions:['a']},['wrist']).calibrated)
})

test('v2 checks actual sparse episode IDs and chunk placement even when file counts match',async()=>{
 const source=await inventory(fixture(true))
 assert.equal(source.views[0].missing,1)
 assert.equal(source.views[1].missing,0)
 assert.equal(source.views[1].files,2)
 const c=commands(source,['wrist'],'lab/grips','1'.repeat(40),'CC-BY-4.0')
 assert.equal(c.inspect,'python3 field.py ./arm-01 --inspect --camera=wrist')
 assert.equal(c.prepare,'python3 field.py ./arm-01 ./prepared --camera=wrist --repo=lab/grips --revision='+'1'.repeat(40)+' --license=CC-BY-4.0 --slug arm --name=grips')
 assert(!commands(source,['front'],'lab/grips','f'.repeat(40),'test').prepare)
})

test('untrusted snapshot fields never become executable shell text',async()=>{
 const source=await inventory(fixture())
 for(const unsafe of ['../run','a(b)','x; exit','$(echo ok)','a\necho','x\`echo ok\`','space here']){
  const {inspect}=commands({...source,folder:unsafe},['wrist'],'owner/dataset','a'.repeat(40),'test')
  assert.equal(inspect,'python3 field.py ./snapshot --inspect --camera=wrist')
  assert(!commands(source,['wrist'],'owner/'+unsafe,'a'.repeat(40),'test').prepare)
  assert(!commands(source,['wrist'],'owner/dataset','a'.repeat(40),unsafe).prepare)
 }
 assert(!commands(source,['wrist'],'../run','a'.repeat(40),'test').prepare)
 assert(!commands(source,['wrist'],'lab/run','main','test').prepare)
})

test('missing tables, wrong roots, duplicate camera roles and limits block planning',async()=>{
 const all=fixture()
 const missing=await inventory([all[0],...all.slice(3)])
 assert.equal(missing.issues.length,2)
 assert.match(cameraPlan(missing,['wrist']).issue,/telemetry/)
 assert(!hasSnapshot([file('other/meta/info.json')]))
 await assert.rejects(inventory([...all,all[2]]),/unique/)
 await assert.rejects(inventory([...all,file('x','x','nested')]),/one snapshot/)
 const info=JSON.parse(await all[0].text())
 const check=()=>inventory([file('meta/info.json',JSON.stringify(info)),...all.slice(1)])
 info.total_frames=25001
 assert.match(cameraPlan(await check(),['wrist']).issue,/25,000/)
 info.total_frames=5000001
 await assert.rejects(check(),/5,000,000/)
 info.total_frames=22
 info.features['other.Wrist']={dtype:'video'}
 await assert.rejects(check(),/unique final/)
 info.features['bad.view;']={dtype:'video'}
 await assert.rejects(check(),/camera channels/)
})
