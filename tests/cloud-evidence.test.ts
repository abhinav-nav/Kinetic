import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {cameraReference,digestOf,matchesRecording} from '../src/cloudEvidence.ts'
import manifest from '../studio/reference/decisions.json'

test('training footage requires the pinned public revision and matching frame count',()=>{
 const snapshot='hf:'+manifest.dataset+'@'+manifest.revision
 for(const ep of manifest.episodes){
  const clip=cameraReference(snapshot,ep.id,ep.frames)
  if(manifest.split.train.includes(ep.id)){
   assert.equal(clip,ep)
   for(const view of [0,1])assert(existsSync('public/assets/field-ur5-'+ep.id+'-'+view+'.mp4'))
  }else assert.equal(clip,undefined)
  for(const other of [snapshot+'1',manifest.telemetrySHA256,'hf:another/data@'+manifest.revision]){
   assert.equal(cameraReference(other,ep.id,ep.frames),undefined)
  }
  assert.equal(cameraReference(snapshot,ep.id,ep.frames+1),undefined)
 }
})
test('a different ZIP is identified locally before refit',async()=>{
 const a=Uint8Array.from([80,75,3,4,1]),b=a.slice()
 b[4]=2
 const digest=await digestOf(a.buffer)
 assert(await matchesRecording(a.buffer,digest))
 assert.equal(await matchesRecording(b.buffer,digest),false)
 assert.equal(await matchesRecording(a.buffer,'unknown'),false)
})
