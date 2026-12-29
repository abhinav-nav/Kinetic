import {test} from 'node:test'
import assert from 'node:assert/strict'
import {unzipSync,zipSync,strToU8} from 'fflate'
import {robotArchive,robotFolder} from '../src/robotArchive.ts'
import {guess,inspect,local} from '../src/projectImport.ts'
import {checkProjectSize,type Episode} from '../src/studioProject.ts'

const data={
 'meta/info.json':strToU8('{"codebase_version":"v2.1"}'),
 'meta/episodes.jsonl':strToU8('{"episode_index":4,"length":400}'),
 'meta/segment_tags.json':strToU8('[{"episode_index":4,"source":"shared"}]'),
 'data/chunk-000/episode_000004.parquet':strToU8('telemetry')
}
const marker='device-only'
const archive=(parts:Record<string,Uint8Array>)=>new File([zipSync(parts).slice().buffer],'run.zip')
const fixture={
 ...data,
 'README.md':strToU8(marker),
 'videos/chunk-000/observation.images.wrist/episode_000004.mp4':strToU8(marker),
 'meta/notes.json':strToU8(marker),
 'extra.csv':strToU8(marker),
 'nested/meta/tasks.jsonl':strToU8(marker)
}
test('LeRobot packaging has an explicit allowlist and keeps videos and unrelated files local',async()=>{
 const wrapped=Object.fromEntries(Object.entries(fixture).map(([path,file])=>['sample/'+path,file]))
 const got=await robotArchive(archive(wrapped))
 assert(got)
 assert.equal(got.cameras,1)
 assert.equal(got.skipped,4)
 assert.deepEqual(got.members,Object.keys(data).sort())
 const bytes=await got.file.arrayBuffer()
 assert(!Buffer.from(bytes).includes(marker))
 assert.deepEqual(unzipSync(new Uint8Array(bytes)),data)
 const [camera]=await got.cameraFiles()
 assert.equal(await camera.text(),marker)
 assert.equal(guess(camera.name,[{id:4,label:'4'},{id:1,label:'1'}] as Episode[]),4)
 const folder=await robotFolder(Object.entries(wrapped).reverse().map(([path,file])=>new File([file.slice().buffer],path)))
 assert(folder)
 assert.deepEqual(await folder.file.arrayBuffer(),bytes)
 assert.deepEqual(await (await robotArchive(archive(data)))!.file.arrayBuffer(),bytes)
})
test('evidence names preserve long recording IDs and leave ambiguous matches unassigned',()=>{
 const labels=['1800000000000000000','1800000000000000001','1800000000000000002','1','7','002','2']
 const episodes=labels.map((label,id)=>({label,id})) as Episode[]
 for(const ext of ['mp4','webm','pdf','txt','wav','jpg']){
  assert.equal(guess('view_1_episode_1800000000000000002.'+ext,episodes),2)
  assert.equal(guess('episode_000007_'+ext+'.'+ext,episodes),4)
  assert.equal(guess('episode_002.'+ext,episodes),null)
 }
 assert.equal(guess('episode_1800000000000000003.mp4',episodes),null)
 assert.equal(guess('episode_1_episode_7.mp4',episodes),null)
 assert.equal(guess('episode_0_camera_1.mp4',episodes),null)
 assert.equal(guess('wrist_1_7.mp4',episodes),null)
 assert.equal(guess('wrist_1800000000000000001.mp4',episodes),1)
})
test('v3 preserves episode index and task shards, and does not guess a shared video file belongs to one episode',async()=>{
 const keys=['meta/info.json','meta/tasks.parquet','meta/episodes/chunk-000/file-000.parquet','data/chunk-000/file-000.parquet']
 const got=await robotArchive(archive(Object.fromEntries([...keys,'videos/wrist/chunk-000/file-000.mp4'].map(k=>[k,strToU8('x')]))))
 assert(got)
 assert.deepEqual(got.members,keys.sort())
 assert.equal(got.cameras,0)
})
test('unrelated archives stay on the local path and malformed datasets stop before conversion',async()=>{
 assert.equal(await robotArchive(archive({'example.csv':strToU8('episode,state,action')})),null)
 await assert.rejects(robotArchive(archive({'meta/info.json':strToU8('{}')})),/Missing LeRobot/)
 await assert.rejects(robotArchive(archive({...data,'other/meta/info.json':strToU8('{}')})),/multiple/)
 await assert.rejects(robotArchive(archive({...data,'data/../name':strToU8('x')})),/relative paths|open this ZIP/)
 await assert.rejects(robotArchive(new File(['abc'],'bad.zip')),/open this ZIP/)
 await assert.rejects(robotFolder([new File(['{}'],'meta/info.json'),new File(['x'],'meta/info.json')]),/multiple/)
 await assert.rejects(robotArchive(archive({...data,'meta/tasks.parquet':new Uint8Array(12*1024**2)})),/12 MiB/)
})
test('local portable limits protect both dimensions and do not truncate a CSV silently',async()=>{
 checkProjectSize(55_000,28)
 checkProjectSize(60_000,32)
 assert.throws(()=>checkProjectSize(60_001,1),/60,000/)
 assert.throws(()=>checkProjectSize(50_001,40),/2 million/)
 await assert.rejects(local([new File(['episode,state,action\n'+'1,0,1\n'.repeat(60_001)],'too-many.csv')]),/60,000/)
})
test('interrupted conversions explain how to retry without reselecting, and retain server errors',async t=>{
 const input='owner/dataset'
 const request=t.mock.method(globalThis,'fetch',async()=>{throw new TypeError('Failed to fetch')})
 await assert.rejects(inspect(input),/Send for conversion again/)
 request.mock.mockImplementation(async()=>new Response('incomplete'))
 await assert.rejects(inspect(input),/Incomplete telemetry download.*Send for conversion again/)
 request.mock.mockImplementation(async()=>Response.json({error:'Missing episode index'},{status:422}))
 await assert.rejects(inspect(input),/Missing episode index/)
})
