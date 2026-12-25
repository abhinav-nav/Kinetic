import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createCanvas} from '@napi-rs/canvas'
import {readFileSync} from 'node:fs'
import {canStartLive,createPreflight,recognizeClip} from '../src/preflight.ts'
import {tracker} from '../src/engine.ts'
const w=320,h=180
function scene(redX=65,size=26,second=false,bg='#ccc'){
 const c=createCanvas(w,h).getContext('2d')
 c.fillStyle=bg;c.fillRect(0,0,w,h)
 c.fillStyle='#19a360';c.fillRect(52,117,26,26)
 c.fillStyle='#d62e20'
 if(size)c.fillRect(redX-size/2,51-size/2,size,size)
 if(second)c.fillRect(202,85,22,22)
 return c.getImageData(0,0,w,h)
}
const frame=scene()
test('live setup requires a continuous stable window on the same clock',()=>{
 const read=createPreflight(w,h,'camera')
 for(const t of [0,100,200,300])assert.equal(read(frame,t,t).phase,'steady')
 const good=read(frame,400,400)
 assert(canStartLive(good,440))
 assert(!canStartLive(good,800))
 assert(!canStartLive(good,300))
 assert.equal(read(frame,400,810).phase,'frozen')
 assert.equal(read(frame,510,920).phase,'steady')
})
test('a preview cannot stand in for live stability',()=>{
 const first=createPreflight(w,h,'file')(frame,0,0)
 assert.equal(first.phase,'preview')
 assert(!canStartLive(first,0))
 assert.deepEqual(first.sample,tracker(w,h)(frame,0))
})
test('ambiguous components, wrong location, size and occlusion provide distinct coaching',()=>{
 const check=createPreflight(w,h,'file')
 const ambiguous=check(scene(65,26,true),0,0)
 assert.equal(ambiguous.targets.red.count,2)
 assert.equal(ambiguous.sample.red,null)
 assert.match(ambiguous.message,/2 red candidates/)
 assert.match(check(scene(65,0),0,0).message,/not detected/)
 assert.match(check(scene(100),0,0).message,/Center/)
 assert.match(check(scene(65,48),0,0).message,/too large/)
})
test('an in-zone shift restarts stability and lost detection clears it',()=>{
 const read=createPreflight(w,h,'camera')
 for(const t of [0,100,200,300,400])read(frame,t,t)
 const shift=read(scene(71),500,500)
 assert.equal(shift.targets.red.condition,'aligned')
 assert.equal(shift.stableMs,0)
 assert.equal(shift.phase,'steady')
 assert.equal(read(scene(65,0),600,600).phase,'adjust')
 assert.equal(read(frame,700,700).phase,'steady')
})
test('warnings for an extreme background are advisory, not automatic exclusions',()=>{
 const read=createPreflight(w,h,'file')
 for(const [bg,re] of [['#fff',/highlights/],['#090909',/dark/]] as const){
  const result=read(scene(65,26,false,bg),0,0)
  assert.equal(result.phase,'preview')
  assert.match(result.exposure.warning!,re)
 }
})
test('renamed compressed examples still have simulated provenance',async()=>{
 const buffer=(clip:string)=>readFileSync('src/clips/'+clip+'.mp4')
 const url=(clip:string)=>'data:video/mp4;base64,'+buffer(clip).toString('base64')
 const refs={clean:url('clean'),detour:url('detour'),bump:url('bump')}
 for(const name of ['clean','detour','bump'])assert.equal(await recognizeClip(new Blob([buffer(name)]),refs),name)
 const changed=buffer('clean');changed[1234]^=1
 assert.equal(await recognizeClip(new Blob([changed]),refs),null)
})
