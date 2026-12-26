import test from 'node:test'
import assert from 'node:assert/strict'
import {retakes} from '../src/retakes.ts'
import type {Item} from '../src/workspaceApi.ts'

const time=(n:number)=>new Date(Date.UTC(2026,11,26,0,0,n)).toISOString()
function item(key:string,parent?:string,patch:Partial<Item>={}):Item{
 return {
  id:'item-'+key,projectId:'station',takeId:'take-'+key,parentTakeId:parent===undefined?undefined:'take-'+parent,
  version:1,created:time(0),submittedBy:'Operator',origin:'camera',simulated:false,
  task:{object:'red',bin:'blue'},source:'Local',result:{status:'ready',at:1000,onset:500,reason:'Settled'},
  audit:'consistent',reason:'Settled',hold:false,finalFramePass:true,review:'pending',reviewedBy:null,
  reviewedAt:null,note:'',claim:null,sha256:'0'.repeat(64),...patch
 }
}
const accepted={review:'accepted',reviewedBy:'Reviewer',reviewedAt:time(20)} as const
const excluded={...accepted,review:'excluded'} as const
const held=item('root',undefined,{hold:true})

test('empty and independent takes have no invented family or issue',()=>{
 for(const rows of [[],[held,item('unrelated',undefined,accepted)]]){
  const r=retakes(rows)
  assert.deepEqual(r.families,[])
  assert.equal(r.byId.size,0)
  assert.equal(r.invalid.size,0)
 }
})

test('out-of-order branches preserve parent order, sort siblings and credit one actual decision',()=>{
 const a=item('a','root',{created:time(3)})
 const b=item('b','root',{...accepted,created:time(3),reviewedAt:time(29),origin:'video'})
 const c=item('c','root',{created:time(1)})
 const d=item('d','a',{...accepted,created:time(2)})
 const rows=[d,b,c,a,held],before=structuredClone(rows)
 for(const order of [rows,[...rows].reverse()]){
  const {families,byId,invalid}=retakes(order)
  assert.equal(invalid.size,0)
  assert.equal(families.length,1)
  const [family]=families
  assert.equal(family.original,held)
  assert.deepEqual(family.attempts,[held,c,a,b,d])
  assert.equal(family.recoveredBy,d)
  assert.equal(byId.size,5)
  for(const row of rows){
   assert.equal(byId.get(row.id),family)
   assert(!byId.has(row.takeId))
  }
 }
 assert.deepEqual(rows,before)
})

test('successful originals still show retries while only exclusions and holds can recover',()=>{
 const retry=item('retry','root',accepted)
 for(const original of [item('root'),item('root',undefined,accepted),item('root',undefined,{...excluded,reviewedBy:null})]){
  const {families:[family]}=retakes([retry,original])
  assert.equal(family.original,original)
  assert.deepEqual(family.attempts,[original,retry])
  assert.equal(family.recoveredBy,undefined)
 }
 const original=item('root',undefined,{...excluded,reviewedAt:time(8)})
 assert.equal(retakes([original,retry]).families[0].recoveredBy,retry)
})

test('pending, held, disputed and placeholder approvals cannot resolve a failure',()=>{
 for(const patch of [
  {review:'pending' as const},{hold:true},{reviewedBy:null},{reviewedBy:'   '},{reviewedAt:null},
  {reviewedAt:'invalid'},{audit:'discrepancy' as const},{result:{...held.result,status:'block' as const}},excluded
 ]){
  const retry=item('retry','root',{...accepted,...patch})
  const result=retakes([held,retry])
  assert.equal(result.families.length,1)
  assert.equal(result.families[0].recoveredBy,undefined)
 }
})

test('broken branches and their descendants never repair a valid sibling chain',()=>{
 const valid=item('valid','root')
 const rejected=[
  item('missing','absent'),item('downstream','missing',accepted),
  item('cross','root',{...accepted,projectId:'elsewhere'}),
  item('renamed','root',{task:{object:'green',bin:'blue'}}),item('restored','renamed',accepted),
  item('bin','root',{...accepted,task:{object:'red',bin:'gold'}}),
  item('simulation','root',{origin:'fixture',simulated:true}),item('nested','simulation',{...accepted,origin:'test',simulated:true}),
  item('mislabelled','root',{...accepted,origin:'test'}),
  item('wrong-key',undefined,{...accepted,parentTakeId:held.id}),
  item('empty-link',undefined,{...accepted,parentTakeId:''})
 ]
 const result=retakes([valid,...rejected,held])
 assert.equal(result.families.length,1)
 assert.deepEqual(result.families[0],{original:held,attempts:[held,valid]})
 assert.equal(result.byId.size,2)
 assert.equal(result.invalid.size,rejected.length)
 for(const row of rejected)assert(result.invalid.get(row.id))
})

test('duplicate take IDs in a project and colliding workspace IDs invalidate the whole affected branch',()=>{
 for(const other of [
  item('duplicate','root',{takeId:'take-a'}),
  item('duplicate','root',{id:'item-a'})
 ]){
  const a=item('a','root',accepted),child=item('child','a',accepted)
  for(const order of [[held,a,other,child],[child,other,a,held]]){
   const result=retakes(order)
   assert.equal(result.families.length,0)
   assert.equal(result.byId.size,0)
   assert(result.invalid.has(a.id)&&result.invalid.has(other.id)&&result.invalid.has(child.id))
   assert(!result.invalid.has(held.id))
  }
 }
})

test('a project can reuse a take ID without inheriting recovery from another project',()=>{
 const simulation={simulated:true,projectId:'simulation'}
 const original=item('copy',undefined,{...simulation,hold:true,takeId:held.takeId,origin:'fixture'})
 const approved=item('practice','root',{...simulation,...accepted,origin:'test'})
 const pending=item('pending','root')
 const result=retakes([approved,pending,original,held])
 assert.equal(result.families.length,2)
 assert.equal(result.invalid.size,0)
 assert.equal(result.byId.get(held.id)?.recoveredBy,undefined)
 assert.equal(result.byId.get(approved.id)?.original,original)
 assert.equal(result.byId.get(original.id)?.recoveredBy,approved)
})

test('cycles, self-links and downstream acceptances never become origins',()=>{
 const rows=[item('a','c',{hold:true}),item('b','a'),item('c','b'),item('child','b',accepted),item('self','self')]
 const result=retakes(rows)
 assert.equal(result.families.length,0)
 assert.equal(result.byId.size,0)
 for(const row of rows)assert.match(result.invalid.get(row.id)!,/cycle/i)
})

test('deep chains and missing ancestors use bounded traversal without recursive calls',()=>{
 const chain=Array.from({length:18000},(_,i)=>item(String(i),i?String(i-1):undefined,
  i===0?{hold:true}:i===17999?accepted:{})).reverse()
 const full=retakes(chain)
 assert.equal(full.byId.size,chain.length)
 assert.equal(full.families[0].recoveredBy,chain[0])
 assert.equal(full.families[0].attempts.length,chain.length)
 const broken=retakes(chain.slice(0,-1))
 assert.equal(broken.invalid.size,chain.length-1)
 assert.equal(broken.byId.size,0)
 assert.equal(broken.families.length,0)
})
