import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {all,controlWins,held,study,studyCSV,totalTests,totals,trials} from '../src/homeStudy.ts'
import decisions from '../studio/reference/decisions.json'
import signals from '../src/reviewSignals.json'
import {trainEpisodes} from '../src/operatorRules.ts'

test('benchmark covers exactly the eight training holds on the pinned source split',()=>{
 assert.equal(study.dataset,decisions.dataset)
 assert.equal(study.revision,decisions.revision)
 assert.deepEqual(study.split,decisions.split)
 assert.deepEqual(trials.map(t=>t.episode),trainEpisodes.filter(e=>e.hold).map(e=>e.id))
 assert.equal(study.validationFrames,decisions.episodes.filter(e=>study.split.validation.includes(e.id)).reduce((n,e)=>n+e.frames,0))
 assert.equal(trainEpisodes.reduce((n,e)=>n+e.frames,0),16570)
 assert.deepEqual(study.seeds,[42,43,44,45,46,47,48,49,50,51])
 assert.equal(totalTests,80)
 assert.equal(controlWins,totalTests)
 assert.equal(trials.reduce((n,t)=>n+t.better,0),52)
 assert.equal(held.toFixed(6),'0.105921')
 assert.equal(all.toFixed(6),'0.103745')
 assert.deepEqual(trials.map(t=>t.better),[6,7,6,7,2,8,6,10])
 for(const t of trials){
  const clip=decisions.episodes.find(e=>e.id===t.episode)!
  assert.equal(t.original,clip.frames)
  assert.equal(t.reason,clip.hold)
  assert(t.restored>0&&t.restored<=clip.frames)
  assert.equal(t.scores.length,study.seeds.length)
  assert(t.scores.every(s=>s.control>0&&s.score>0&&s.base>0&&Number.isFinite(s.change)))
 }
})

test('80-row CSV matches the previously released paired episode 20 benchmark',()=>{
 const rows=studyCSV.trim().split('\n').slice(1).map(l=>l.split(',').map(Number))
 assert.equal(new Set(rows.map(([id,seed])=>id+'-'+seed)).size,80)
 const paired=readFileSync('studio/reference/paired_review.csv','utf8').trim().split('\n').slice(1)
 const twenty=rows.filter(r=>r[0]===20)
 assert.equal(twenty.length,paired.length)
 for(const [i,line] of paired.entries()){
  const [seed,validation,n,restored,a,b,c]=line.split(',').map(Number)
  const [,trialSeed,count,added,v,control,base,score]=twenty[i]
  assert.deepEqual([trialSeed,count,added,v],[seed,n,restored-n,validation])
  for(const [m,q] of [[a,control],[b,base],[c,score]])assert(Math.abs(m-q)<1e-7)
 }
})

test('hero gripper traces and pick markers use actual UR5 frames',()=>{
 const {csv}=JSON.parse(readFileSync('public/assets/field-ur5.json','utf8')) as {csv:string}
 for(const [id,s] of Object.entries(signals)){
  const rows=csv.split('\n').filter(row=>row.startsWith(id+','))
  assert.deepEqual(s.gripper,rows.map(row=>Number(row.split(',').at(-1))))
  assert.deepEqual(s.picks,decisions.episodes[+id].picks)
  assert.equal(rows.length,decisions.episodes[+id].frames)
 }
 assert.deepEqual([totals.episodes,totals.frames,totals.labels,totals.correct,totals.crops,totals.rejected,totals.swapped],[153,61392,139,177,178,146,147])
})
