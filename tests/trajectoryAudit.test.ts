import {test} from 'node:test'
import assert from 'node:assert/strict'
import {auditTrajectory,trajectoryDemo,trajectoryIssuesCsv,trajectoryLimits} from '../src/trajectoryAudit.ts'

const row=(frame:number,extra:Record<string,unknown>={})=>({
  episode_index:11,frame_index:frame,timestamp:frame/10,action:[frame/10,0],...extra
})
const json=(...rows:unknown[])=>rows.map(v=>JSON.stringify(v)).join('\n')
const series=(n:number,build:(i:number)=>unknown)=>json(...Array.from({length:n},(_,i)=>build(i)))
const codes=(text:string)=>auditTrajectory(text).issues.map(i=>i.kind)

test('synthetic demo produces exact independent evidence intervals and a serializable report',()=>{
  const text=trajectoryDemo()
  assert.equal(text,trajectoryDemo())
  assert.ok(text.trim().split('\n').every(s=>JSON.parse(s).synthetic===true))
  const report=auditTrajectory(text)
  assert.equal(report.synthetic,true)
  assert.equal(report.version,'kinetic.trajectory.v1')
  assert.equal(report.frameCount,237)
  assert.equal(report.episodeCount,4)
  assert.deepEqual(report.episodes.map(e=>e.status),['clean','hold','inspect','inspect'])
  assert.deepEqual(report.issues.map(i=>[i.episodeIndex,i.kind,i.startFrame,i.endFrame,i.axis]),[
    [1,'missing_frames',20,22,null],[1,'timing_gap',19,23,null],
    [2,'stuck_action',15,37,null],[3,'action_jump',31,33,1]
  ])
  assert.equal(report.issues[0].startSec,0.633333)
  assert.equal(report.issues[0].endSec,0.766667)
  assert.deepEqual(JSON.parse(JSON.stringify(report)),report)
  const csv=trajectoryIssuesCsv(report)
  assert.match(csv,/^episode_index,kind,severity,start_frame,end_frame,start_sec,end_sec,axis,message\r\n/)
  assert.match(csv,/1,missing_frames,hold,20,22,/)
  assert.equal(csv.trim().split('\r\n').length,5)
  assert.doesNotMatch(csv,/observation.state|task_index/)
})

test('a synthetic row marks a mixed report, including when a CSV is reimported',()=>{
  assert.equal(auditTrajectory(json(row(0))).synthetic,false)
  assert.equal(auditTrajectory(json(row(0),row(1,{synthetic:true}))).synthetic,true)
  const csv='episode_index,frame_index,timestamp,action.0,synthetic\n1,1,0,1,false\n1,2,0.1,2,'
  for(const v of ['1','True'])assert.equal(auditTrajectory(csv+v).synthetic,true)
  assert.equal(auditTrajectory(csv+'0').synthetic,false)
})

test('short episodes and interleaved arbitrary IDs keep encounter order and independent clocks',()=>{
  const report=auditTrajectory('\uFEFF\n'+json(row(5),row(98,{episode_index:121,timestamp:0}),row(6)))
  assert.deepEqual(report.episodes.map(e=>e.episodeIndex),[11,121])
  assert.equal(report.issues.length,0)
  assert.equal(report.episodes[1].fps,null)
  assert.equal(report.episodes[1].durationSec,0)
  assert.equal(report.episodes[0].stateWidth,null)
  assert.deepEqual(report.episodes[0].samples.map(s=>s.frame),[5,6])
  assert.equal(trajectoryIssuesCsv(report).trim().split('\n').length,1)
})

test('duplicate or backward clocks, duplicate indices and missing frames are reported in input order',()=>{
  const report=auditTrajectory(json(row(40),row(40),row(39),row(42)))
  assert.deepEqual(report.issues.map(x=>x.kind),['frame_order','time_order','frame_order','time_order','missing_frames'])
  assert.equal(report.episodes[0].status,'hold')
  const missing=report.issues.at(-1)!
  assert.deepEqual([missing.startFrame,missing.endFrame],[40,41])
  assert.ok(report.issues.every(i=>i.severity==='hold'))
  assert.equal(report.episodes[0].samples.length,4)
})

test('median cadence tolerates jitter, exposes a single large delay and accepts a supplied rate',()=>{
  const input=series(11,i=>row(i,{timestamp:Math.round((i/10+(i>=5?.6:0)+(i%2)*.001)*1000)/1000}))
  const audited=auditTrajectory(input)
  assert.equal(audited.episodes[0].cadence,'median')
  assert.ok(Math.abs(audited.episodes[0].fps!-10)<.2)
  assert.deepEqual(audited.issues.map(i=>[i.kind,i.startFrame,i.endFrame]),[['timing_gap',4,5]])
  const short=json(row(0),row(1,{timestamp:.3}))
  assert.equal(auditTrajectory(short).issues.length,0)
  const explicit=auditTrajectory(short,{fps:10})
  assert.equal(explicit.episodes[0].cadence,'provided')
  assert.deepEqual(explicit.issues.map(i=>i.kind),['timing_gap'])
  for(const fps of [NaN,Infinity,0,-1,.09,1001])assert.throws(()=>auditTrajectory(short,{fps}),/frame rate/)
})

test('non-finite values and shape drift are holds, never zero-filled and never counted as jumps',()=>{
  const text=json(row(0,{action:[1],'observation.state':[0,2]}),row(1,{action:['bad',0],'observation.state':[4]}),
    row(2,{action:[null,0]}),row(3,{action:[1,999999],'observation.state':[2,1]})).replace('999999','1e999')
  const report=auditTrajectory(text)
  const [ep]=report.episodes
  assert.equal(ep.actionWidth,2)
  assert.equal(ep.stateWidth,2)
  assert.deepEqual(ep.samples[3].action,[1,null])
  assert.equal(ep.samples[2].state,null)
  assert.equal(ep.issues.filter(x=>x.kind==='invalid_vector').length,4)
  assert.equal(ep.issues.filter(x=>x.kind==='width_change').length,2)
  assert.ok(ep.issues.every(x=>x.severity==='hold'))
  assert.deepEqual(JSON.parse(JSON.stringify(report)),report)
  for(const action of [null,'',[],false])assert.deepEqual(codes(json(row(0,{action}))),['invalid_vector'])
})

test('a repeated setpoint needs changing state, sufficient duration and a contiguous task',()=>{
  const run=(n:number,mode:string)=>series(n,i=>row(i,{action:[0,1],task_index:mode==='task'&&i>=4?2:1,
    ...(mode==='no state'?{}:{'observation.state':[mode==='static'?0:i/10]})}))
  assert.deepEqual(codes(run(6,'motion')),['stuck_action'])
  assert.deepEqual(codes(run(5,'motion')),[])
  assert.deepEqual(codes(run(16,'no state')),[])
  assert.deepEqual(codes(run(16,'static')),[])
  assert.deepEqual(codes(run(8,'task')),[])
  const gap=series(8,i=>row(i,{action:[2],timestamp:i/10+(i>=4?1:0),'observation.state':[i]}))
  assert.deepEqual(codes(gap),['timing_gap'])
})

test('per-axis robust baselines keep unrelated scale, episode boundaries and clock gaps separate',()=>{
  const spikes=series(24,i=>row(i,{action:[10000*i,i===10?.002:i*.000001],
    'observation.state':[i===18?500:0]}))
  const report=auditTrajectory(spikes)
  assert.deepEqual(report.issues.map(i=>[i.kind,i.axis,i.startFrame,i.endFrame]),
    [['action_jump',1,9,11],['state_jump',0,17,19]])
  assert.equal(report.episodes[0].status,'inspect')
  const afterGap=series(24,i=>row(i,{timestamp:i/10+(i>=12?2:0),action:[i>=12?100:0]}))
  assert.deepEqual(codes(afterGap),['timing_gap'])
  assert.deepEqual(codes(series(7,i=>row(i,{action:[i===3?500:0]}))),[])
})

test('simple CSV accepts reordered axes and CRLF, identifies corrupt cells and rejects malformed tables',()=>{
  const header='episode_index,frame_index,timestamp,action.1,action.0,observation.state.0,task_index'
  const text=header+'\r\n3,0,0,"2",1,5,4\r\n3,1,1e-1,NaN,1.2,5.5,4'
  const report=auditTrajectory(text)
  assert.equal(report.format,'csv')
  assert.deepEqual(report.episodes[0].samples[0],{frame:0,time:0,action:[1,2],state:[5],taskIndex:4})
  assert.deepEqual(report.issues.map(i=>[i.kind,i.axis]),[['invalid_vector',1]])
  for(const invalid of [header,header+'\n1,2',header+',action.0\n',header.replace('action.1','action.2'),
    header.replace('timestamp','seconds'),header+'\n0,0,abc,0,0,1,1'])assert.throws(()=>auditTrajectory(invalid))
})

test('unaddressable rows reject the entire input with safe diagnostics and explicit bounds',()=>{
  for(const bad of ['','\n\t','[]','{bad json}',json({}),json({episode_index:0,frame_index:1,timestamp:0}),
    json(row(-1)),json(row(.2)),json(row(0,{episode_index:'3'})),json(row(0,{timestamp:null})),
    json(row(0,{task_index:-1})),json(row(0,{action:Array(65).fill(0)}))])assert.throws(()=>auditTrajectory(bad))
  assert.throws(()=>auditTrajectory(json(row(0))+'\n{PRIVATE_PAYLOAD'),(e:Error)=>
    e.message.includes('Line 2')&&!e.message.includes('PRIVATE_PAYLOAD'))
  assert.throws(()=>auditTrajectory(' '.repeat(trajectoryLimits.maxBytes+1)),/8 MiB/)
  assert.throws(()=>auditTrajectory(series(501,i=>row(0,{episode_index:i}))),/500 episodes/)
  assert.throws(()=>auditTrajectory(series(25_001,i=>row(i))),/25,000/)
})
