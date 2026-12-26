import test from 'node:test'
import assert from 'node:assert/strict'
import {eventWindow,frameIndex,loopTime,stepTime,playerKey} from '../src/playback.ts'

const samples=[31,95,210,405,583,780,900,1055,1130,1450,1630,1780,1900].map(t=>({t}))
test('frame stepping follows stored timestamps, including between frames',()=>{
 assert.equal(frameIndex(samples,0),0)
 assert.equal(stepTime(samples,0,-1),31)
 assert.equal(stepTime(samples,160,-1),31)
 assert.equal(stepTime(samples,160,1),210)
 assert.equal(stepTime(samples,405,1),583)
 assert.equal(stepTime(samples,1900,1),1900)
})
test('event loop keeps context, clamps at either end and displays the final observation',()=>{
 const window=eventWindow(samples,780,900)
 assert.deepEqual(window,{start:210,end:1630})
 assert.equal(loopTime(window,0),210)
 assert.equal(loopTime(window,1499),1630)
 assert.equal(loopTime(window,1620),210)
 assert.deepEqual(eventWindow(samples,95,1780),{start:31,end:1900})
 assert.equal(loopTime(eventWindow([{t:12}],12,12),530),12)
})
test('player shortcuts only navigate evidence or toggle playback',()=>{
 const key=(key:string)=>playerKey(key,samples,200,780,900)
 assert.equal(key('ArrowLeft'),31)
 assert.equal(key('ArrowRight'),210)
 assert.equal(key('Home'),31)
 assert.equal(key('End'),1900)
 assert.equal(key('o'),780)
 assert.equal(key('d'),900)
 assert.equal(key('l'),'loop')
 assert.equal(key(' '),'play')
 for(const k of ['Enter','Tab','a','x','Delete','Escape'])assert.equal(key(k),undefined)
})
