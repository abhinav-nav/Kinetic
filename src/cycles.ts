import type {TrajectoryEpisode} from './trajectoryAudit.ts'
export type Cycle={close:number,open:number,wrist:number}
// A command interval is evidence of an attempt, not contact or successful release.
export function cycles(ep:TrajectoryEpisode,binary:boolean,gripper:number):Cycle[]{
 if(ep.status==='hold')return []
 const g=ep.samples.map(s=>s.action[gripper]!)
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
  const winner=valley(g,low,range,peaks)
  if(winner)pairs.push(winner)
 }
 return pairs
}

// A noisy trace can have thousands of peaks. Precompute minima for blocks of
// length 1, 2, 4, ... so comparisons never copy or rescan entire intervals.
function valley(values:number[],low:number,range:number,peaks:number[]):Cycle|undefined{
 if(peaks.length<2)return
 const blocks=[Float64Array.from(values)]
 for(let size=2;size<=values.length;size*=2){
  const prev=blocks.at(-1)!,level=new Float64Array(values.length-size+1)
  for(let i=0;i<level.length;i++)level[i]=Math.min(prev[i],prev[i+size/2])
  blocks.push(level)
 }
 let best=0,bestLeft=-1,winner:Cycle|undefined
 for(const left of peaks){
  // Visit the longest intervals first. Once even the maximum possible
  // dip cannot match the current score, shorter intervals cannot win.
  for(let j=peaks.length-1;j>=0;j--){
   const right=peaks[j],length=right-left
   if(length<20||(values[left]-low)*Math.sqrt(length)<best)break
   const k=31-Math.clz32(length)
   const min=Math.min(blocks[k][left],blocks[k][right-(1<<k)])
   const dip=Math.min(values[left],values[right])-min
   if(dip<.12*range||dip*Math.sqrt(length)<best)continue
   const h=min+.45*dip
   let from=left,to=right
   for(let i=k;i>=0;i--){
    const width=1<<i
    if(from+width<=right&&blocks[i][from]>=h)from+=width
    if(to-width>=left&&blocks[i][to-width]>=h)to-=width
   }
   if(to-from<12)continue
   const score=dip*Math.sqrt(to-from)
   // Match the earliest opening peaks on ties, independent of scan direction.
   if(score<best||score===best&&left!==bestLeft)continue
   best=score;bestLeft=left
   winner={close:from,open:to,wrist:Math.min(from+11,to-1)}
  }
 }
 return winner
}
