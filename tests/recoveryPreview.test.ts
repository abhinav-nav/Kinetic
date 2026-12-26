import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import excerpt from '../src/recoveryView.json'
import run from '../src/mined.json'
import type {Pack} from '../src/field.ts'

test('landing comparison matches both footage streams, every gripper sample and the saved return label',()=>{
 const pack:Pack=JSON.parse(readFileSync('public/assets/field-ur5.json','utf8'))
 const episode=pack.episodes.find(e=>e.id===16)!
 const label=run.labels.ur5.find(e=>e.episode===16)!
 assert.equal(excerpt.instruction,label.proposed.instruction)
 assert.equal(label.proposed.kind,'recovery')
 assert.equal(excerpt.original,episode.task)
 assert.equal(episode.frames,316)
 assert.equal(excerpt.fps,30)
 assert.equal(excerpt.fps,pack.fps)
 assert.equal(excerpt.measured.length,episode.frames)
 assert.deepEqual(pack.cameras,['global','wrist'])
 assert.deepEqual(episode.cameras.map(c=>c.file),['field-ur5-16-0.mp4','field-ur5-16-1.mp4'])
 const {frame,close,open}=label.events[0]
 assert.deepEqual([excerpt.frame,excerpt.close,excerpt.open],[frame,close,open])
 const state=4+pack.actions.length+pack.states.indexOf('gripper')
 const action=4+pack.actions.indexOf('gripper')
 const samples=pack.csv.split('\n').filter(line=>line.startsWith('16,')).map(line=>line.split(',').map(Number))
 assert.deepEqual(excerpt.measured,samples.map(r=>r[state]))
 assert.deepEqual(samples.map(r=>r[action]),samples.map((_,i)=>i>=close&&i<open?0:1))
})
