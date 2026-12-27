export type FitValue={nmae:number,channels?:{name:string,nmae:number}[]}
export type FitReport={
 models:{curated:FitValue,unfiltered:FitValue},
 counts:{trainFrames:number,curatedFrames:number,validationFrames:number,validationEpisodes:number},
 operator?:{snapshot:string,decisions:{action:string}[]},
 split:{validation:number[]}
}
// Only numeric evidence leaves this boundary. No dataset IDs, labels or uploaded rows.
export function comparison(report:FitReport,previous?:FitReport|null){
 const {counts:c,models:m}=report
 const stillSame=previous&&previous.operator?.snapshot===report.operator?.snapshot&&report.operator&&
  JSON.stringify(previous.split.validation)===JSON.stringify(report.split.validation)&&
  previous.counts.validationFrames===c.validationFrames&&previous.counts.trainFrames===c.trainFrames
 const axes=m.curated.channels??[]
 const changes=axes.map((axis,i)=>{
  const other=m.unfiltered.channels?.[i]
  const delta=other?.name===axis.name?axis.nmae-other.nmae:NaN
  return {axis:i,delta}
 }).filter(x=>Number.isFinite(x.delta)).sort((a,b)=>b.delta-a.delta)
 return {all:m.unfiltered.nmae,curated:m.curated.nmae,previous:stillSame?previous.models.curated.nmae:null,
  trainFrames:c.trainFrames,curatedFrames:c.curatedFrames,validationFrames:c.validationFrames,
  validationEpisodes:c.validationEpisodes,holds:report.operator?.decisions.filter(d=>d.action==='hold').length??0,
  changes:changes.slice(0,3)}
}
export type Comparison=ReturnType<typeof comparison>
export function decision(x:Comparison){
 const delta=x.curated-x.all
 return {baseline:delta>0?'all':delta<0?'curated':'tie',delta,
  reviewDelta:x.previous===null?null:x.curated-x.previous,inspect:x.changes[0]?.axis}
}
