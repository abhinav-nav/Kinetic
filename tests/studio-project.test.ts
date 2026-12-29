import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {attach,loadExample,local,normalize,partitionKey,validationGroups} from '../src/projectImport.ts'
import {fresh,serialize,parseProject,openBundle,validateFit,importDecisions,sameProfile,sameRunSettings} from '../src/studioProject.ts'
import manifest from '../studio/reference/decisions.json'

const table=async(ext='csv')=>local([new File([readFileSync('studio/templates/assembly.'+ext)],'table.'+ext)])
test('paired telemetry files preserve their validation IDs across import order and remapping',async()=>{
 const row=(id:number)=>JSON.stringify({episode_index:id,state:[id],action:[id+1]})
 const train=new File([[2,3,4].map(row).join('\n')],'train.jsonl')
 const validation=new File([row(0)+'\n'+row(1)],'validation.jsonl')
 for(const pair of [[train,validation],[validation,train]]){
  const t=await local(pair)
  assert.equal(t.fileSplit,'split')
  const {project}=await attach(fresh(),t,t.mapping,t.fps,false,['4'])
  assert.deepEqual(project.split,{train:[2,3,4],validation:[0,1]})
  const legacy=t.mapping.filter(m=>m.role!=='split')
  assert.deepEqual(validationGroups(normalize(t,legacy,t.fps,['4'])),['0','1'])
 }
 const plain=await local([train])
 assert.equal(plain.fileSplit,undefined)
 assert.deepEqual(validationGroups(normalize(plain,plain.mapping,plain.fps,['2'])),['2'])
 const csv=new File(['episode_index,state.0,action.0\n0,0,1\n'],'val.csv')
 const mixed=await local([csv,train])
 assert.deepEqual(validationGroups(normalize(mixed,mixed.mapping,mixed.fps)),['0'])
})
test('paired files reject conflicting declarations, empty shards and malformed records by name',async()=>{
 const data=(id:number,split:string)=>JSON.stringify({episode:id,group:'same',state:[1],action:[2],Split:split})
 const training=new File([data(0,'train')],'train.jsonl')
 const other=(s:string)=>new File([s],'validation.jsonl')
 const pair=await local([training,other(data(1,'val'))])
 assert.equal(pair.fileSplit,'Split')
 assert.throws(()=>normalize(pair,pair.mapping,pair.fps),/same side/)
 await assert.rejects(local([training,other(data(1,'train'))]),/validation\.jsonl.*conflicts/)
 await assert.rejects(local([training,other('')]),/validation\.jsonl.*empty/)
 await assert.rejects(local([training,other(' \n')]),/validation\.jsonl.*No telemetry rows/)
 await assert.rejects(local([training,other('\n'+data(1,'val')+'\n\n{')]),/validation\.jsonl.*line 4/)
 await assert.rejects(local([training,new File(['episode,state,action\n'],'part.csv')]),/part\.csv.*No telemetry rows/)
})
test('JSONL refuses repeated keys and ambiguous flattened axes without leaking parser input',async()=>{
 const bad=(line:string)=>local([new File(['\n\n'+line],'take.jsonl')])
 for(const line of [
  '{"episode":1,"action":[1],"action":[2]}',
  '{"episode":1,"observation":{"state":[1],"st\\u0061te":[2]}}',
  '{"episode":1,"items":[{"a":0,"a":2}]}',
  '{"episode":1,"observation":{"state":[1]},"observation.state.0":2}'
 ])await assert.rejects(bad(line),/take\.jsonl.*line 3.*Duplicate/)
 await assert.rejects(bad('{"episode":4,"state":1e500}'),/line 3.*finite/)
 await assert.rejects(bad('{"task":"invalid field value",}'),(e:Error)=>
  /line 3.*syntax/.test(e.message)&&!e.message.includes('invalid field value'))
 const task='At 11:50 say "left: right" and use the \\ mark.'
 const row=JSON.stringify({episode:1,task,observation:{state:[1]},action:[2],meta:[{name:'a:b'},{name:'c:d'}]})
 assert.equal((await bad(row)).rows[0].task,task)
})
test('adjacent 64-bit JSONL episode and group IDs stay distinct across portable export',async()=>{
 const ids=['1800000000000000000','1800000000000000001','1800000000000000002']
 const rows=ids.map(id=>'{"episode_id":'+id+',"recording_id":'+id+',"state":[1],"action":[2]}')
 const t=await local([new File([rows.join('\n')],'takes.jsonl')])
 const {data,project}=await attach(fresh(),t,t.mapping,t.fps)
 assert.deepEqual(project.split,{train:[0,1],validation:[2]})
 const opened=await openBundle(JSON.stringify({project,telemetry:JSON.stringify(data)}))
 assert.deepEqual(opened.data.episodes.map(e=>e.label),ids)
 assert.deepEqual(opened.data.episodes.map(e=>e.group),ids)
})
test('vector shape and missing samples point to the original shard and line after blank records',async()=>{
 const item={episode:1,observation:{state:[0,1]},action:[1,2]}
 const first=new File([JSON.stringify(item)],'a.jsonl')
 const pair=(action:unknown[])=>local([first,new File(['\n\n'+JSON.stringify({...item,episode:2,action})],'b.jsonl')])
 await assert.rejects(pair([1]),/b\.jsonl.*line 3.*missing action\.1/)
 await assert.rejects(pair([1,2,3]),/b\.jsonl.*line 3.*unexpected action\.2/)
 const t=await pair([1,null])
 assert.throws(()=>normalize(t,t.mapping,t.fps),/b\.jsonl.*line 3.*invalid action\.1/)
 const csv=await local([new File(['episode,state,action\n1,0,1\n'],'a.csv'),new File(['episode,state,action\n2,,1\n'],'b.csv')])
 assert.throws(()=>normalize(csv,csv.mapping,csv.fps),/b\.csv.*row 2.*invalid state/)
})
test('Portable custom data, units, digest, decision boundaries and no credential fields',async()=>{
 for(const ext of ['csv','jsonl']){
  const t=await table(ext)
  assert.equal(t.fps,20)
  const {data,project}=await attach(fresh(),t,t.mapping,t.fps)
  assert.equal(data.episodes.length,4)
  assert.deepEqual(data.episodes[0].state[0],[0,1])
  assert.deepEqual(project.split,{train:[0,1,2],validation:[3]})
  project.profile.robot='Assembly'
  validateFit(project)
  const text=serialize(project)
  assert.deepEqual(parseProject(text),project)
  assert.throws(()=>parseProject(JSON.stringify({...project,secret:'123'})))
  assert.throws(()=>serialize({...project,name:'test-credential'},['test-credential']))
  const telemetry=JSON.stringify(data)
  assert.equal((await openBundle(JSON.stringify({project,telemetry}))).data.episodes.length,4)
  await assert.rejects(openBundle(JSON.stringify({project,telemetry:telemetry+' '})))
  t.rows[0][t.mapping.find(m=>m.role==='action')!.field]='0.32'
  await assert.rejects(attach(project,t,t.mapping,t.fps,true),/Different data/)
  assert.throws(()=>parseProject(JSON.stringify({...project,decisions:[{id:3,reason:'x',evidence:'x',action:'hold',instruction:'test',operator:'test',excerpt:'',language:'en-IN'}]})))
 }
})
test('a custom partition follows recordings through feature edits and stays scoped to its source and grouping',async()=>{
 const t=await table()
 const original=await attach(fresh(),t,t.mapping,t.fps,false,['bench-1','bench-2'])
 const {source}=original.data
 const key=partitionKey(source,t.mapping)
 const renamed=t.mapping.map(c=>c.role==='action'?{...c,name:'axis_'+c.name,unit:'native'}:c)
 assert.equal(key,partitionKey(source,renamed))
 const remapped=await attach(original.project,t,renamed,t.fps,false,validationGroups(original.data))
 assert.deepEqual(remapped.project.split,{train:[2,3],validation:[0,1]})
 assert.notEqual(remapped.project.snapshot,original.project.snapshot)
 assert.notEqual(key,partitionKey(source+'2',renamed))
 for(const role of ['episode','group','split'] as const){
  assert.notEqual(key,partitionKey(source,renamed.map(c=>c.role==='task'?{...c,role}:c)))
 }
})
test('decision import handles serialized field order and still requires matching source, split, profile and evidence',async()=>{
 const t=await table()
 const {project}=await attach(fresh(),t,t.mapping,t.fps)
 project.profile.robot='Bench'
 project.assets.push({kind:'camera',id:0,file:'episode_0.mp4',name:'Wrist',offset:0,digest:'a'.repeat(64)})
 const saved=structuredClone(project)
 saved.decisions.push({id:0,action:'hold',operator:'Recheck',instruction:'Recheck',language:'en-IN',reason:'Recheck',evidence:'Frame 3',excerpt:''})
 const text=serialize(saved)
 project.name='Another run'
 project.fit.epochs=5
 const copied=importDecisions(project,text)
 assert.deepEqual(copied,{...project,decisions:saved.decisions})
 assert.equal(project.decisions.length,0)
 for(const mismatch of [
  {source:{...project.source,digest:'b'.repeat(64)}},
  {snapshot:'c'.repeat(64)},
  {split:{train:[0,1,3],validation:[2]}},
  {profile:{...project.profile,robot:'Different'}},
  {assets:[{...project.assets[0],id:1}]},
  {assets:[{...project.assets[0],offset:1}]},
  {assets:[]}
 ])assert.throws(()=>importDecisions({...project,...mismatch},text),/differs/)
 saved.decisions[0].id=3
 assert.throws(()=>importDecisions(project,JSON.stringify(saved)),/Invalid project/)
})
test('resumed run and profile comparisons ignore serialization order and workspace titles only',async()=>{
 const t=await table()
 const {project}=await attach(fresh(),t,t.mapping,t.fps)
 project.profile.robot='Bench'
 project.assets.push({kind:'camera',id:0,file:'episode_0.mp4',name:'Wrist',offset:0,digest:'a'.repeat(64)})
 project.decisions.push({id:0,action:'hold',operator:'Inspect',instruction:'Inspect',language:'en-IN',reason:'Inspect',evidence:'Frame 6',excerpt:''})
 const resumed=parseProject(serialize(project))
 assert(sameProfile(project.profile,resumed.profile))
 assert(sameRunSettings(project,resumed))
 assert(sameRunSettings(project,{...resumed,name:'Renamed'}))
 assert(!sameProfile(project.profile,{...resumed.profile,steps:resumed.profile.steps.slice().reverse()}))
 for(const edit of [
  {snapshot:'b'.repeat(64)},
  {decisions:[]},
  {profile:{...resumed.profile,task:'Changed'}},
  {split:{train:[0,1,3],validation:[2]}},
  {assets:[{...resumed.assets[0],offset:0.2}]},
  {fit:{...resumed.fit,epochs:7}},
  {fit:{...resumed.fit,epochs:0}},
  {fit:{...resumed.fit,seed:1}},
  {fit:{...resumed.fit,trim:0}}
 ])assert.equal(sameRunSettings(project,{...resumed,...edit}),false)
})
test('sampling estimates use within-episode spans across rounded and interleaved clocks',async()=>{
 const interleaved=async(unit:string,scale:number,hz:number)=>{
  const rows=Array.from({length:301},(_,i)=>[1,2].map(id=>[id,Math.round(scale*(i/hz+id*10)),i,i+1].join(',')))
  return local([new File(['episode,t_'+unit+',state,action\n'+rows.flat().join('\n')],'interleaved.csv')])
 }
 for(const [unit,scale,hz] of [['s',1,1],['ms',1e3,30],['us',1e6,50],['ns',1e9,29.97]] as const){
  const t=await interleaved(unit,scale,hz)
  assert.equal(t.fps,hz)
  const {data}=await attach(fresh(),t,t.mapping,t.fps)
  assert.equal(data.episodes[1].times.length,301)
  assert(Math.abs(data.episodes[1].times[300]-20-300/hz)<.00001)
 }
 const gap=await local([new File(['episode,t_ms,state,action\n1,0,0,0\n1,40,1,1\n1,60,2,2'],'missing.csv')])
 assert.equal(gap.fps,50)
 assert.throws(()=>normalize(gap,gap.mapping,gap.fps),/timestamp gap at frame 1/)
})
test('a sustained rate mismatch cannot be hidden by the per-frame jitter tolerance',async()=>{
 const t=await table()
 for(const r of t.rows)if(r.run_id==='bench-4')r.t_ms=String(+r.t_ms*1.25)
 await assert.rejects(attach(fresh(),t,t.mapping,t.fps),/bench-4 averages 16 Hz/)
 const explicit=await local([new File(['episode,t_ms,fps,state,action\n1,0,50,1,1\n1,21,50,1,1\n1,40,50,1,1'],'clock.csv')])
 assert.equal(explicit.fps,50)
 await attach(fresh(),explicit,explicit.mapping,50)
 explicit.rows[2].fps='40'
 await assert.rejects(attach(fresh(),explicit,explicit.mapping,50),/Mixed sample rates/)
})
test('Frame, unit, group, and timestamp errors block fitting',async()=>{
 const t=await table(),read=()=>normalize(t,t.mapping,t.fps)
 t.rows[1].frame='0'
 assert.throws(read,/duplicate/)
 t.rows[1].frame='1';t.rows[1].t_ms='95'
 assert.throws(read,/gap/)
 t.rows[1].t_ms='50';t.mapping.find(m=>m.role==='state')!.unit='deg'
 assert.throws(read,/units/)
 t.mapping.find(m=>m.role==='state')!.unit='rad'
 for(const r of t.rows){r.group='one';r.split=r.run_id==='bench-4'?'validation':'train'}
 t.mapping.push({field:'group',role:'group',name:'group',unit:''},{field:'split',role:'split',name:'split',unit:''})
 assert.throws(read,/same side/)
})
test('Both pinned examples train on the intended recordings',async(t)=>{
 t.mock.method(globalThis,'fetch',async(path:string)=>new Response(readFileSync('public'+path)))
 for(const type of ['ur5','so101'] as const){
  const input=await loadExample(type)
  const {data,project}=await attach(fresh(),input,input.mapping,input.fps)
  assert.equal(data.episodes.length,type==='ur5'?53:50)
  if(type==='ur5')assert.deepEqual(project.split.train,manifest.split.train)
  else assert(project.split.train.includes(0))
 }
})

test('Kinetic partition keeps the trimmed frame origin and ignores auxiliary files',async()=>{
 const {zipSync,strToU8}=await import('fflate')
 const items=[0,1].map(i=>({episode:i,group:'g'+i,task:'Stack tile',first:2,endExclusive:4,rows:2,split:i?'validation':'train'}))
 const manifest={version:'kinetic.split.v1',train:1,validation:1,actions:['target'],states:['pose'],fps:10,rows:4,items,draft:true}
 const partition=(i:number)=>strToU8('episode_index,frame_index,timestamp,state.0,action.0\n'+i+',2,0.2,1,2\n'+i+',3,0.3,3,4\n')
 const source=()=>new File([zipSync({'train.csv':partition(0),'validation.csv':partition(1),'manifest.json':strToU8(JSON.stringify(manifest)),
  'review.json':strToU8('{}'),'training/train.csv':partition(1),'read_training.py':strToU8('ignored')}).slice().buffer],'split.zip')
 const t=await local([source()])
 assert.match(t.source.label,/Draft split with unreviewed episodes/)
 manifest.draft=false
 assert.doesNotMatch((await local([source()])).source.label,/Draft split/)
 const {project,data}=await attach(fresh(),t,t.mapping,t.fps)
 assert.deepEqual(project.split,{train:[0],validation:[1]})
 assert.deepEqual(data.episodes[1].times,[.2,.3])
 items[0].first=0
 await assert.rejects(local([source()]),/inconsistent interval/)
})
test('A malformed portable dataset cannot enter review even with a self-consistent hash',async()=>{
 const {sha}=await import('../src/studioProject.ts')
 const t=await table()
 const {data,project}=await attach(fresh(),t,t.mapping,t.fps)
 for(const value of [{...data,other:'unexpected'},{...data,episodes:data.episodes.map(e=>({...e,task:{}}))}]){
  const telemetry=JSON.stringify(value)
  await assert.rejects(openBundle(JSON.stringify({project:{...project,snapshot:await sha(telemetry)},telemetry})),/Invalid episodes/)
 }
})
