import type {TrajectoryEpisode} from './trajectoryAudit.ts'
export type Cycle={close:number,open:number,wrist:number}
// A command interval is evidence of an attempt, not contact or successful release.
export function cycles(ep:TrajectoryEpisode,binary:boolean):Cycle[]{
 if(ep.status==='hold')return []
 const g=ep.samples.map(s=>s.action.at(-1)!)
 const pairs:Cycle[]=[]
 if(binary){
  let start=-1
  for(let i=1;i<g.length;i++){
   if(g[i-1]===1&&g[i]===0)start=i
   if(start>=0&&g[i-1]===0&&g[i]===1){
    pairs.push({close:start,open:i,wrist:Math.min(start+18,i-1)});start=-1
   }
  }
 }else{
  // Single-object SO-101 recordings. Find a sustained valley between
  // the two opening peaks. Normalize against this episode's own range.
  const high=Math.max(...g),low=Math.min(...g),range=high-low
  if(range<=0)return []
  const peaks:number[]=[]
  for(let i=1;i<g.length-1;i++)if(g[i]>low+.43*range&&g[i]>=g[i-1]&&g[i]>g[i+1])peaks.push(i)
  let best=0
  for(const l of peaks)for(const r of peaks){
   if(r-l<20)continue
   const min=Math.min(...g.slice(l,r))
   const dip=Math.min(g[l],g[r])-min
   if(dip<.12*range)continue
   const h=min+.45*dip
   const from=g.findIndex((v,i)=>i>=l&&v<h)
   let to=r
   while(to>l&&g[to-1]>=h)to--
   if(from<l||to-from<12)continue
   const score=dip*Math.sqrt(to-from)
   if(score<=best)continue
   best=score;pairs[0]={close:from,open:to,wrist:Math.min(from+11,to-1)}
  }
 }
 return pairs
}
