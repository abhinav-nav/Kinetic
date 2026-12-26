import test from 'node:test'
import assert from 'node:assert/strict'
import {createCanvas} from '@napi-rs/canvas'
import {createServer} from 'vite'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {makeTake} from '../src/archive.ts'
import {simulate,type Scene} from '../src/scene.ts'

test('review UI exposes frame navigation and suppresses approval and positive cues for a late hold',async()=>{
 const vite=await createServer({configFile:false,envFile:false,appType:'custom',server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
 try{
  const {Player}=await vite.ssrLoadModule('/src/view.tsx')
  const task={object:'red',bin:'blue'} as const
  const command={source:'Local',text:'red to blue',task} as const
  function render(scene:Scene){
   const ctx=createCanvas(320,180).getContext('2d') as unknown as CanvasRenderingContext2D
   const c=makeTake({origin:'fixture',command,scene,samples:simulate(ctx,scene,task)})
   return renderToStaticMarkup(createElement(Player,{c,stored:c,enabled:true}))
  }
  const held=render('return')
  assert.match(held,/Compare ending/)
  for(const text of ['Loop change','Placement changed','Inspect flagged frame','Next frame','Previous frame','Change after placement','Exclude from dataset','Audit hold','aria-valuetext="Frame'])assert.ok(held.includes(text),text)
  assert.doesNotMatch(held,/Approve take|Play operator cue/)
  const clean=render('clean')
  assert.match(clean,/Loop decision/)
  assert.match(clean,/disabled="" class="primary"[^>]*>.*Approve take/)
  assert.match(clean,/Play operator cue/)
  assert.doesNotMatch(clean,/Placement changed|Audit hold/)
 }finally{await vite.close()}
})

test('side-by-side preview shows the largest visible displacement in the incident window without moving its onset',async()=>{
 const {excursionFrame,eventWindow}=await import('../src/playback.ts')
 const {continuity}=await import('../src/continuity.ts')
 const task={object:'red',bin:'blue'} as const
 for(const scene of ['detour','return'] as const){
  const ctx=createCanvas(320,180).getContext('2d') as unknown as CanvasRenderingContext2D
  const samples=simulate(ctx,scene,task)
  const t=makeTake({origin:'fixture',command:{source:'Local',text:'red to blue',task},scene,samples})
  const issue=continuity(samples,task,t.result)
  const from=issue?.at??t.result.onset
  const through=eventWindow(samples,from,issue?.through??t.result.at).end
  const block=scene==='detour'?'green':'red'
  const preview=excursionFrame(samples,block,issue?t.result.at:0,from,through)
  assert(preview>from&&preview<=through)
  if(issue)assert.equal(excursionFrame(samples,'both',t.result.at,from,through),preview)
  assert(samples.some(s=>s.t===preview))
  assert.equal(from,scene==='detour'?2400:4600)
  assert.equal(excursionFrame(samples.map(s=>({...s,[block]:null})),block,0,from,through),from)
 }
})
