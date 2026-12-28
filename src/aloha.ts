import data from '../studio/reference/aloha_results.json'

type Run=typeof data.tasks[number]['folds'][number]['runs'][number]
export function summary(runs:Run[]){
 const mean=(key:'high'|'random'|'full')=>runs.reduce((n,r)=>n+r[key],0)/runs.length
 const full=mean('full'),high=mean('high'),random=mean('random')
 return {full,high,random,highDelta:100*(high/full-1),randomDelta:100*(random/full-1),
  worse:runs.filter(r=>r.high>r.full).length,n:runs.length}
}
export const aloha=data.tasks.map(t=>({...t,...summary(t.folds.flatMap(f=>f.runs))}))
export const aggregate=aloha.reduce((a,t)=>({worse:a.worse+t.worse,n:a.n+t.n,frames:a.frames+t.frames,episodes:a.episodes+t.episodes}),
 {worse:0,n:0,frames:0,episodes:0})
export const alohaCSV=['task,revision,fold,validation_episodes,high_change_exclusions,random_exclusions,all_train_frames,filtered_frames,validation_frames,seed,full_nmae,high_change_nmae,random_nmae',
 ...aloha.flatMap(t=>t.folds.flatMap((f,i)=>f.runs.map(r=>[t.task,t.revision,i+1,f.validation.join('|'),f.high.join('|'),f.random.join('|'),f.trainFrames,f.keptFrames,f.validationFrames,r.seed,r.full,r.high,r.random].join(','))))].join('\n')+'\n'
