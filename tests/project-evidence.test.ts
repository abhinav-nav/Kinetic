import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileAssets,linkedEvidence,matchEvidence,mediaProject} from '../src/projectEvidence.ts'
import {assetKey,fresh,parseProject,serialize} from '../src/studioProject.ts'

const task=JSON.parse(readFileSync('public/assets/field-so101.json','utf8')).episodes[1].task
const note=(name:string)=>new File([task],name)
const recordings=[0,1].map(i=>new File([readFileSync('public/assets/field-so101-'+i+'-0.mp4')],'take-'+i+'.mp4'))
const notes=[note('episode_0.txt'),note('episode_1.txt')]

test('shared procedures keep independent file handles and episode assignments',async()=>{
 const {d,p}=await mediaProject(fresh(),recordings)
 const data={...d,episodes:d.episodes.map(ep=>({...ep,label:String(ep.id)}))}
 const {assets,files}=await fileAssets(data,notes)
 assert.equal(assets[0].digest,assets[1].digest)
 assert.deepEqual(assets.map(a=>a.id),[0,1])
 assert.equal(files.size,2)
 for(const [i,a] of assets.entries())assert.equal(files.get(assetKey(a)),notes[i])
 assert.deepEqual(parseProject(serialize({...p,assets})).assets,assets)
 assert.throws(()=>serialize({...p,assets:[assets[0],assets[0]]}))
 await assert.rejects(fileAssets(data,[notes[0],notes[0]]),/Duplicate attachment/)
 await assert.rejects(fileAssets(data,[notes[0]],assets,files),/Duplicate attachment/)
})

test('reconnecting one shared note never satisfies a second episode and failed batches are atomic',async()=>{
 const {d}=await mediaProject(fresh(),recordings)
 const {assets}=await fileAssets(d,[...notes,...recordings])
 const partial=await matchEvidence(assets,[notes[1]])
 assert.equal(partial.size,1)
 assert.equal(partial.get(assetKey(assets[1])),notes[1])
 await assert.rejects(matchEvidence(assets,[recordings[0],note('renamed.txt')],partial),/original filename/)
 await assert.rejects(matchEvidence(assets,[new File([task+'!'],notes[0].name)],partial),/Evidence differs/)
 assert.equal(partial.size,1)
 const moved=new File([recordings[0]],'moved.mp4')
 const complete=await matchEvidence(assets,[moved,notes[0],recordings[1]],partial)
 assert.equal(complete.size,4)
 assert.equal(complete.get(assetKey(assets[2])),moved)
 assert.equal(complete.get(assetKey(assets[0])),notes[0])
})

test('a media project still requires distinct recordings while later attachments may share bytes',async()=>{
 await assert.rejects(mediaProject(fresh(),notes),/Duplicate recordings detected/)
 const {d,p,files}=await mediaProject(fresh(),recordings)
 const attached=await fileAssets(d,notes,p.assets,files)
 const saved=parseProject(serialize({...p,assets:attached.assets}))
 const restored=await mediaProject(saved,[notes[1],recordings[1],notes[0],recordings[0]],true)
 assert.equal(restored.files.size,4)
 assert.deepEqual(restored.d,d)
 for(const [key,file] of attached.files)assert.equal(restored.files.get(key),file)
})

test('run restoration keeps only exact listed evidence, including when two notes have the same bytes',async()=>{
 const {d}=await mediaProject(fresh(),recordings)
 const {assets,files}=await fileAssets(d,[...notes,...recordings])
 const restored=linkedEvidence([assets[3],assets[0]],files)
 assert.deepEqual([...restored.values()],[notes[0],recordings[1]])
 assert.equal(restored.has(assetKey(assets[1])),false)
 assert.equal(restored.has(assetKey(assets[2])),false)
 assert.equal(files.size,4)
 assert.equal(linkedEvidence([],files).size,0)
})
