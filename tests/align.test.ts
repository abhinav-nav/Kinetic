import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {align} from '../server/align.ts'
const load=(file:string)=>readFileSync('scripts/robotics/example/'+file,'utf8')
const input={csv:load('index.csv'),evidence:load('synthetic-export.json'),fps:40,episode:7,anchors:JSON.parse(load('anchors.json')).anchors,simulation:true,consent:true}
test('local alignment matches exact recorder IDs',async()=>{
 const {alignment}=await align(input)
 assert.equal(alignment.clock.skew_ppm,1200)
 assert.equal(alignment.pairs.length,61)
 assert.equal(alignment.window.first_frame_index,112)
 assert.equal(alignment.window.last_frame_index,120)
})
test('CLI wrapper rejects a dropped row, missing consent or foreign columns',async()=>{
 const r=await align({...input,csv:input.csv.replace(/^244,.*\n/m,'')})
 assert.match(r.error||'',/dropout/)
 await assert.rejects(()=>align({...input,consent:false}))
 const extra=await align({...input,csv:input.csv.replace('timestamp','timestamp,operator')})
 assert(extra.error)
})
