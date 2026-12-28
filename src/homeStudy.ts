import study from '../studio/reference/hold_study.json'
import mining from './mining-bench.json'

const mean=(xs:number[])=>xs.reduce((a,b)=>a+b,0)/xs.length
export const samples=mining.sections
export const totals={
 episodes:samples.reduce((n,x)=>n+x.episodes,0),
 frames:samples.reduce((n,x)=>n+x.frames,0),
 labels:samples.reduce((n,x)=>n+x.ready,0),
 candidates:samples.reduce((n,x)=>n+x.proposed,0),
 correct:samples.reduce((n,x)=>n+x.clef,0),
 crops:samples.reduce((n,x)=>n+x.picks,0),
 swapped:samples.reduce((n,x)=>n+x.swapped,0),
 rejected:samples.reduce((n,x)=>n+x.contradicted,0),
}
export const held=mean(study.held),all=mean(study.unfiltered)
export const trials=study.rows.map(row=>{
 const scores=row.scores.map((score,i)=>({
  seed:study.seeds[i],score,base:study.held[i],control:study.unfiltered[i],
  change:(score/study.held[i]-1)*100
 }))
 const average=mean(row.scores)
 return {...row,scores,average,change:(average/held-1)*100,
  better:scores.filter(s=>s.change<0).length}
})
export const controlWins=trials.flatMap(r=>r.scores).filter(s=>s.control<Math.min(s.base,s.score)).length
export const totalTests=trials.length*study.seeds.length
export const studyCSV=[
 'episode,seed,held_train_frames,restored_frames,validation_frames,unfiltered_nmae,held_nmae,restored_nmae,relative_change_percent',
 ...trials.flatMap(r=>r.scores.map(s=>[r.episode,s.seed,study.trainFrames,r.restored,study.validationFrames,s.control,s.base,s.score,s.change].join(',')))
].join('\n')+'\n'
export {study}
