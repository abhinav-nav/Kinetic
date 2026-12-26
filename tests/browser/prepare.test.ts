import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join,dirname} from 'node:path'
import {spawnSync} from 'node:child_process'
import {mkdirSync,readFileSync,writeFileSync,readdirSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {createHash} from 'node:crypto'
import {unzipSync} from 'fflate'
import type {Pack} from '../../src/field.ts'
import {temporaryStation} from './station.ts'

const button='Prepare on this computer'
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')

function fixture(folder:string){
 const p:Pack=JSON.parse(readFileSync('public/assets/field-ur5.json','utf8'))
 const ep=p.episodes[16]
 function save(path:string,data:string|Buffer){
  mkdirSync(dirname(join(folder,path)),{recursive:true})
  writeFileSync(join(folder,path),data)
 }
 save('meta/info.json',JSON.stringify({
  codebase_version:'v2.1',total_frames:ep.frames,total_episodes:1,robot_type:p.robot,fps:p.fps,
  features:{action:{shape:[p.actions.length],names:p.actions},'observation.state':{shape:[p.states.length],names:p.states},
   'observation.images.global':{dtype:'video'},'observation.images.wrist':{dtype:'video'}}
 }))
 save('meta/episodes.jsonl',JSON.stringify({episode_index:ep.id,length:ep.frames,tasks:[ep.task]}))
 const table='data/chunk-000/episode_000016.parquet'
 save(table,'placeholder')
 for(const camera of ep.cameras)save(camera.original,readFileSync('public/assets/'+camera.file))
 save('README.md','Ignore this unrelated file')
 save('private.txt','outside of the input list')
 return {p,ep,table}
}

// Reconstruct a one-episode input from the licensed UR5 trace and footage.
// The optional Python toolchain stays outside the web and reviewer packages.
function parquet(folder:string){
 const {p,ep,table}=fixture(folder)
 const script=[
  'import sys, json, pyarrow as pa, pyarrow.parquet as pq, numpy, shutil',
  'assert shutil.which("ffmpeg") and shutil.which("ffprobe")',
  'pq.write_table(pa.Table.from_pylist(json.load(sys.stdin)), sys.argv[1])'
 ].join('\n')
 const rows=p.csv.split('\n').filter(s=>s.startsWith(ep.id+',')).map(line=>{
  const [episode_index,frame_index,timestamp,task_index,...rest]=line.split(',').map(Number)
  return {episode_index,frame_index,timestamp,task_index,action:rest.slice(0,p.actions.length),'observation.state':rest.slice(p.actions.length)}
 })
 assert.equal(rows.length,ep.frames)
 const opts={cwd:folder,env:{PATH:process.env.PATH,UV_NO_CONFIG:'1',UV_PYTHON_DOWNLOADS:'never'},timeout:20000,input:JSON.stringify(rows)}
 const args=['-I','-B','-c',script,table]
 if(spawnSync('python3',args,opts).status===0)return true
 return spawnSync('uv',['run','--offline','--no-project','--python','3.12','--with','pyarrow==20.0.0','--with','numpy','python',...args],opts).status===0
}

test('reviewer keeps the offline command and never offers the local worker',async t=>{
 const {base,page,root}=await temporaryStation(t,true)
 const dir=join(root,'camera')
 fixture(dir)
 const response=await fetch(base+'/api/prepare',{method:'POST',headers:{origin:base,'content-type':'application/octet-stream'},body:'small'})
 assert.equal(response.status,404)
 await page.goto(base+'/?station=import')
 await page.getByLabel('Prepared LeRobot folder').setInputFiles(dir)
 await page.getByText('Build conversion command').waitFor()
 assert.equal(await page.getByRole('button',{name:button}).count(),0)
})

test('preparation validates origin and request type, reports bad data and removes temporary files',async t=>{
 const {base,page,root,click}=await temporaryStation(t)
 const folder=join(root,'review')
 fixture(folder)
 const post=(origin:string,type='application/octet-stream')=>fetch(base+'/api/prepare',
  {method:'POST',headers:{origin,'content-type':type},body:'invalid'})
 assert.equal((await post('http://localhost:1')).status,403)
 assert.equal((await post(base,'application/json')).status,403)
 assert.equal((await post(base)).status,422)
 await page.goto(base+'/?station=import')
 await page.getByLabel('Prepared LeRobot folder').setInputFiles(folder)
 await page.getByText(/Private recording · 5 files/).waitFor()
 await click(button)
 const panel=page.getByRole('region',{name:'Local preparation'})
 await panel.getByRole('alert').waitFor({timeout:35000})
 assert.equal(await panel.getByRole('button',{name:'Open in review'}).count(),0)
 assert(await page.getByLabel('Include wrist').isEnabled())
 assert.doesNotMatch(await panel.innerText(),/\/Users\/|Traceback|private.txt|file:\/\/|\.env/)
 await clean(root)
})

async function clean(root:string){
 for(let tries=0;tries<100;++tries){
  if(!readdirSync(root).some(k=>k.startsWith('kinetic-prepare-')))return
  await delay(50)
 }
 assert.fail('Temporary preparation data survived')
}

test('the full station cancels, retries, verifies UR5 and reopens the ZIP with the same local source',async t=>{
 const {base,page,root,click}=await temporaryStation(t)
 const folder=join(root,'raw')
 if(process.platform==='win32'||!parquet(folder)){t.skip('Offline PyArrow, NumPy and FFmpeg required');return}
 const posts:string[]=[]
 page.on('request',r=>{if(r.method()==='POST')posts.push(r.url())})
 const read=(file:string)=>readFileSync(join(folder,file))
 const original=digest(read('data/chunk-000/episode_000016.parquet'))
 await page.goto(base+'/?station&set=ur5')
 await page.getByLabel('LeRobot directory').setInputFiles(folder)
 await page.getByText(/Private recording · 5 files/).waitFor()
 assert.deepEqual(posts,[])
 await click(button)
 await page.getByText(/Checking the episode index and samples/).waitFor()
 assert(await page.getByLabel('Include global').isDisabled())
 const conflict=await fetch(base+'/api/prepare',{method:'POST',headers:{origin:base,'content-type':'application/octet-stream'},body:'another'})
 assert.equal(conflict.status,409)
 await click('Cancel preparation')
 await page.getByText('Cancelled. No project changed.').waitFor()
 await clean(root)
 await page.getByLabel('Include global').uncheck()
 await page.getByText(/Private recording · 4 files/).waitFor()
 await click(button)
 await page.getByText(/Verified 1 clip ·/).waitFor({timeout:45000})
 await clean(root)
 const [archive]=await Promise.all([page.waitForEvent('download'),click('Download prepared ZIP')])
 const files=unzipSync(readFileSync(await archive.path()))
 const manifest=files['field-arm.json']
 assert.deepEqual(Object.keys(files).sort(),['field-arm-16-0.mp4','field-arm.json'])
 const p:Pack=JSON.parse(Buffer.from(manifest).toString())
 assert.deepEqual(p.cameras,['wrist'])
 assert.equal(p.local?.inputs.length,4)
 assert.equal(p.frames,316)
 assert.equal(p.episodes[0].cameras[0].sha256,digest(files['field-arm-16-0.mp4']))
 assert.equal(digest(read('data/chunk-000/episode_000016.parquet')),original)
 await click('Open in review')
 await click('Local source')
 await page.getByText(p.revision,{exact:true}).waitFor()
 await click('Close local source')
 const dir=join(root,'unzipped')
 mkdirSync(dir)
 for(const [name,bytes] of Object.entries(files))writeFileSync(join(dir,name),bytes)
 await page.goto(base+'/?station=import')
 await page.getByLabel('Prepared LeRobot folder').setInputFiles(dir)
 await click('Local source')
 await page.getByText(p.revision,{exact:true}).waitFor()
 assert.deepEqual(posts,[base+'/api/prepare',base+'/api/prepare'])
})
