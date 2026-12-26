import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {dirname,join} from 'node:path'
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import {audit,manifestSchema} from './audit.ts'

const root=dirname(fileURLToPath(import.meta.url)),manifest=join(root,'example.json')
const clip={id:'case1',file:'../../../src/clips/clean.mp4',task:{object:'red',bin:'blue'}}

async function temporary(fn:(dir:string)=>Promise<void>){
  const dir=await mkdtemp(join(root,'.smoke-'))
  try{await fn(dir)}finally{await rm(dir,{force:true,recursive:true})}
}

test('H.264 built-in samples survive media decoding and preserve the hidden detour',async()=>{
  const run=await audit(manifest,true)
  assert.equal(run.summary.completed,2)
  assert.equal(run.summary.errors,0)
  assert.equal(run.summary.labels?.exact,2)
  assert.equal(run.summary.labels?.falseReady,0)
  assert.equal(run.summary.labels?.baselineFalseReady,1)
  assert.equal(run.summary.labels?.confusion.block.block,1)
  assert.equal(run.summary.labels?.confusion.ready.ready,1)
  assert.equal(run.summary.labels?.p95LabelToDecisionMs,null)
  assert.deepEqual(run.rows.map(r=>r.observed),['ready','block'])
  for(const r of run.rows){
    if(r.observed==='error')assert.fail(r.error)
    assert.equal(r.evidence.frames,72)
    assert.equal(r.evidence.finalFramePass,true)
    assert.equal(r.evidence.missingFrames,0)
    assert.deepEqual(r.tracks?.slice(0,4).map(s=>s.t),[0,83,167,250])
    assert.equal(r.window.lastSampleMs,5917)
    assert(r.timing.decisionMs>r.timing.onsetMs)
    assert.match(r.pixelTimelineSha256,/^[a-f0-9]{64}$/)
    if(r.observed==='block'){
      assert(r.calibration)
      assert(r.timing.decisionMs>2500&&r.timing.decisionMs<2800)
      assert(r.timing.evidenceSpanMs>=200)
    }
  }
  const rerun=await audit(manifest,true)
  assert.deepEqual(rerun,run)
})
test('H.264 camera displacement requires a hold even when color motion alone passes',async()=>{
  await temporary(async dir=>{
    const path=join(dir,'input.json')
    await writeFile(path,JSON.stringify({version:1,clips:[{...clip,file:'../../../src/clips/bump.mp4'}]}))
    const run=await audit(path,true)
    const r=run.rows[0]
    if(r.observed==='error')assert.fail(r.error)
    assert.equal(r.observed,'ready')
    assert.equal(r.registration.state,'shift')
    assert.equal(r.registration.peakPx,12)
    assert.equal(r.registration.onset,1167)
    assert.equal(r.offsets?.length,r.tracks?.length)
    assert.equal(r.offsets?.[0],null)
    assert.equal(run.summary.alignmentHolds,1)
  })
})
test('unlabeled observation windows do not enter accuracy calculations',async()=>{
  await temporary(async dir=>{
    const name=join(dir,'input.json')
    await writeFile(name,JSON.stringify({version:1,clips:[{...clip,startMs:1000,durationMs:1000}]}))
    const r=await audit(name)
    assert.equal(r.summary.labels,null)
    assert.equal(r.summary.completed,1)
    const item=r.rows[0]
    if(item.observed==='error')assert.fail(item.error)
    assert.equal(item.observed,'review')
    assert.equal(item.window.clipped,true)
    assert(item.window.lastSampleMs<1000)
    assert.equal(item.tracks,undefined)
    assert(!JSON.stringify(r).includes('clean.mp4'))
  })
})
test('labels are scored separately from missing and unreadable video files',async()=>{
  await temporary(async dir=>{
    const name=join(dir,'input.json')
    await writeFile(join(dir,'broken.mp4'),'not a real video')
    await writeFile(name,JSON.stringify({version:1,clips:[
      {...clip,id:'detour',file:'../../../src/clips/detour.mp4',expected:'block',eventMs:2300},
      {...clip,id:'missing',file:'missing.webm',expected:'ready'},
      {...clip,id:'broken',file:'broken.mp4'},
      {...clip,id:'late',startMs:7000}
    ]}))
    const run=await audit(name)
    assert.equal(run.summary.total,4)
    assert.equal(run.summary.errors,3)
    assert.equal(run.summary.labels?.scored,1)
    assert.equal(run.summary.labels?.confusion.ready.error,1)
    const item=run.rows[0]
    if(item.observed==='error')assert.fail(item.error)
    assert.equal(run.summary.labels?.p95LabelToDecisionMs,item.timing.decisionMs-2300)
  })
})
test('bad calibration, invalid labels, URLs and duplicate IDs fail before decode',()=>{
  for(const patches of [
    {id:'invalid id'},{expected:'pass'},{durationMs:15000},{startMs:-1},{eventMs:2},
    {file:'https://example.org/movie.mp4'},{file:'/private/tmp/file.mp4'},{file:'.env'},
    {calibration:{version:1,corners:Array(4).fill({x:0,y:1})}},
    {task:{object:'yellow',bin:'blue'}},{unexpected:'value'},
  ])assert.equal(manifestSchema.safeParse({version:1,clips:[{...clip,...patches}]}).success,false)
  assert.equal(manifestSchema.safeParse({version:1,clips:[clip,clip]}).success,false)
})
test('CLI reports strict mismatches and refuses to replace an earlier report',async()=>{
  await temporary(async dir=>{
    const name=join(dir,'input.json'),out=join(dir,'report.json')
    await writeFile(name,JSON.stringify({version:1,clips:[{...clip,durationMs:700,expected:'ready'}]}))
    const cli=()=>promisify(execFile)(process.execPath,['--import','tsx',join(root,'audit.ts'),name,'--strict','--out',out],{env:{PATH:process.env.PATH},timeout:15000})
    await assert.rejects(cli,{code:1})
    const original=await readFile(out,'utf8')
    assert.equal(JSON.parse(original).summary.labels.confusion.ready.review,1)
    await assert.rejects(cli,{code:2})
    assert.equal(await readFile(out,'utf8'),original)
  })
})
test('compressed post-placement occlusion survives a correct first decision and final frame',async()=>{
  await temporary(async dir=>{
    const name=join(dir,'input.json'),file=join(dir,'censored.mkv')
    await promisify(execFile)('ffmpeg',['-nostdin','-v','error','-threads','1','-filter_threads','1',
      '-protocol_whitelist','file','-i',join(root,'../../src/clips/clean.mp4'),'-an',
      '-vf',"drawbox=x=430:y=35:w=130:h=130:c=gray:t=fill:enable='between(t,4.4,5.25)'",
      '-fps_mode','passthrough','-c:v','mpeg4','-q:v','3','-threads','1',file],
      {env:{PATH:process.env.PATH},timeout:15000})
    await writeFile(name,JSON.stringify({version:1,clips:[{...clip,file:'censored.mkv',expected:'ready'}]}))
    const {rows,summary}=await audit(name)
    const r=rows[0]
    if(r.observed==='error')assert.fail(r.error)
    assert.equal(r.observed,'ready')
    assert.equal(r.evidence.finalFramePass,true)
    assert.equal(summary.continuityHolds,1)
    assert.equal(summary.continuityChecks,0)
    assert.equal(r.continuity?.kind,'missing')
    assert.ok(r.continuity&&r.continuity.at>r.timing.decisionMs)
  })
})

test('a real gap in compressed timestamps forces review instead of duplicated evidence',async()=>{
  await temporary(async dir=>{
    const name=join(dir,'input.json'),file=join(dir,'interrupted.mkv')
    await promisify(execFile)('ffmpeg',['-nostdin','-v','error','-threads','1','-filter_threads','1',
      '-protocol_whitelist','file','-i',join(root,'../../src/clips/clean.mp4'),'-an',
      '-vf',"select='not(between(t,1,1.6))'",'-fps_mode','passthrough','-c:v','mpeg4','-q:v','3','-threads','1',file],
      {env:{PATH:process.env.PATH},timeout:15000})
    await writeFile(name,JSON.stringify({version:1,clips:[{...clip,file:'interrupted.mkv',expected:'review'}]}))
    const {rows}=await audit(name)
    const r=rows[0]
    if(r.observed==='error')assert.fail(r.error)
    assert.equal(r.observed,'review')
    assert.match(r.reason,/clock gap/i)
    assert(r.evidence.maxGapMs>=600)
    assert.equal(r.evidence.finalFramePass,true)
  })
})
