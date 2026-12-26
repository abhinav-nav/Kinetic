// Cross archived text responses with actual measurements from new JPEGs.
// All prompts reuse the same saved and independently decoded positions.
import {writeFileSync} from 'node:fs'
import {isDeepStrictEqual} from 'node:util'
import {makeSequence} from './registration-scenes.ts'
import {auditPixels} from '../src/forensics.ts'
import {taskFit} from '../src/taskFit.ts'
import {comparePairs,type Measurement} from '../src/pairing.ts'
import type {Task} from '../src/domain.ts'
import language from '../public/language.json' with {type:'json'}

const tasks:Task[]=[{object:'red',bin:'blue'},{object:'red',bin:'gold'},{object:'green',bin:'blue'},{object:'green',bin:'gold'}]
const motions:Measurement[]=[]
for(const condition of ['Settled','Exit and return','Brief loss'] as const){
 for(const motion of tasks){
  const {input,read}=await makeSequence('Fixed mat',motion,condition)
  const report=await auditPixels(input,read)
  const decoded=report.frames.map(f=>f.sample)
  const scores=tasks.map(task=>({task,kind:taskFit(input.samples,decoded,task).kind}))
  motions.push({motion,condition,frames:decoded.length,scores})
 }
}
const target=new URL('../src/pairing-bench.json',import.meta.url)
if(process.argv.includes('--check')){
 const stored=(await import('../src/pairing-bench.json',{with:{type:'json'}})).default
 if(!isDeepStrictEqual(stored,motions))throw Error('Pairing measurements changed. Inspect the generated results.')
}else writeFileSync(target,JSON.stringify(motions,null,1)+'\n')
console.log(JSON.stringify(comparePairs(language.rows,motions),null,2))
