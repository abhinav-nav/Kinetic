import test from 'node:test'
import assert from 'node:assert/strict'
import {findPickOrder} from '../src/pickOrder.ts'
import {transferOrder} from '../src/operatorRules.ts'
import {languages} from '../src/operatorLanguages.ts'
import reference from '../studio/reference/decisions.json'

test('all ten saved Mayura responses retrieve the same ordered training grips without releasing holds',()=>{
 const samples=languages.filter(l=>l.code!=='en-IN')
 assert.equal(samples.length,10)
 for(const l of samples){
  const result=findPickOrder(l.code,l.example)!
  assert.equal(result.source.episodes,43)
  assert.equal(result.source.telemetrySHA256,reference.telemetrySHA256)
  assert.deepEqual(result.query.order,['red','blue'])
  assert.deepEqual(result.matches.map(e=>e.id),[0,1,4,8,9,11,12,15,18,20,24,28,29,37,50])
  assert.deepEqual(result.matches.filter(e=>e.hold).map(e=>e.id),[20,37,50])
  for(const e of result.matches){
   assert(!reference.split.validation.includes(e.id))
   const ep=reference.episodes.find(r=>r.id===e.id)!
   assert.deepEqual(e.picks,ep.picks)
   assert.equal(e.hold,ep.hold)
   assert.equal(e.proposedInstruction,ep.instruction)
  }
 }
})
test('edited inputs, wrong languages, unsupported instructions and recovery claims never inherit an order',()=>{
 const hindi=languages[1]
 assert.equal(findPickOrder(hindi.code,hindi.example+' '),null)
 assert.equal(findPickOrder('ta-IN',hindi.example),null)
 assert.equal(findPickOrder('en-IN',languages[0].example),null)
 for(const phrase of ['','Do not place the red cylinder in the box.','Return the red cylinder to the box.','Place the red cylinder on the table.','Place the red cylinder in the box. Then turn left.','Put the blue cube in the box. Leave all other objects outside the box.'])assert.equal(transferOrder(phrase),null)
 assert.deepEqual(transferOrder('Put the blue cube and then the red cylinder in the storage box.'),['blue','red'])
})
