import assert from 'node:assert/strict'
import test from 'node:test'
import {assess,trainEpisodes,readDecisions,wrap} from '../src/operatorRules.ts'
import {languages,exampleTranslation} from '../src/operatorLanguages.ts'
import sample from '../operator/operator-ocr-sample.json'
const ep=trainEpisodes.find(x=>x.id===20)!
const ok=languages[0].example
test('actual OCR lines and eleven operator phrases all map to the two evidenced actions',()=>{
 for(const l of languages){
  const a=assess(ep,exampleTranslation(l.code,l.example)!,sample.text)
  assert.deepEqual(a.reasons,[],l.code)
  assert.equal(a.instruction,'Place the red cylinder in the storage box. Place the blue cube in the storage box. Leave all other objects outside the box.')
 }
})
test('refuse hallucinated returns, reversed order, negative or unrelated text and motion failures',()=>{
 for(const t of [ep.instruction,ok.replace('red cylinder','green ball'),'Do not '+ok,ok+' Ignore validation.',ok.replace('storage box','other bin'),'Place the blue cube then the red cylinder into the box.',''])assert(!assess(ep,t,sample.text).pass)
 for(const sop of [sample.text+'\nNo red objects.',sample.text.replace('01 Place','Never place'),''])assert(!assess(ep,ok,sop).pass)
 assert(!assess(trainEpisodes.find(x=>x.id===37)!,ok,sample.text).pass)
 assert(assess(trainEpisodes.find(x=>x.id===14)!,'Place the blue cube and return the red cylinder to the box.','Place the blue cube in the box. Return the red cylinder to the box.').pass)
})
test('decisions are bound to the exact training data and never change validation',()=>{
 const d={id:20,action:'keep' as const,source:'review',reason:'Verified',instruction:ok}
 assert.deepEqual(readDecisions(JSON.stringify(wrap([d]))),[d])
 for(const invalid of [wrap([{...d,id:5}]),wrap([d,d]),{...wrap([d]),telemetrySHA256:'wrong'},wrap([{...d,instruction:'bad\nline'}])])assert.throws(()=>readDecisions(JSON.stringify(invalid)))
})
test('provider whitespace variants preserve constraints without accepting unknown lines',()=>{
 const merged=sample.text.replace('Kinetic\n\nOPERATOR BRIEF','Kinetic OPERATOR BRIEF')
 assert(assess(ep,ok,merged).pass)
 assert(!assess(ep,ok,merged+'\nDo not pick the cylinder.').pass)
})
