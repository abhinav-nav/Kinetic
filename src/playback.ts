import type {Sample} from './engine.ts'

type Frame=Pick<Sample,'t'>
export function frameIndex(samples:Frame[],time:number){
 return Math.max(0,samples.findLastIndex(f=>f.t<=time))
}

// A media clock can fall between presentation timestamps. Move relative
// to the frame on screen, even with irregular cadence or a dropped sample.
export function stepTime(samples:Frame[],time:number,direction:-1|1){
 const index=frameIndex(samples,time)+direction
 return samples[Math.max(0,Math.min(samples.length-1,index))].t
}
export function eventWindow(samples:Frame[],from:number,to:number){
 const start=samples[frameIndex(samples,from-450)].t
 const end=(samples.find(s=>s.t>=to+650)??samples.at(-1)!).t
 return {start,end}
}
// Choose an illustrative frame inside an already flagged interval. This
// changes only where the player opens. Onset and review decisions stay fixed.
export function excursionFrame(samples:Sample[],block:'red'|'green'|'both',reference:number,from:number,to:number){
 const base=samples[frameIndex(samples,reference)]
 if(!base)return from
 const selected=block==='both'?['red','green'] as const:[block] as const
 let largest=0,at=from
 for(const s of samples){
  if(s.t<from||s.t>to)continue
  for(const k of selected){
   const box=s[k],origin=base[k]
   if(!box||!origin)continue
   const distance=Math.hypot((box.x-origin.x)*16,(box.y-origin.y)*9)
   if(distance>largest){largest=distance;at=s.t}
  }
 }
 return at
}
export function loopTime(window:{start:number,end:number},elapsed:number){
 // Hold an event on the last sample long enough to inspect before wrapping.
 const width=window.end-window.start
 return window.start+Math.min(width,Math.max(0,elapsed)%(width+200))
}
export function playerKey(key:string,samples:Frame[],time:number,onset:number,decision:number){
 switch(key){
  case 'ArrowLeft':return stepTime(samples,time,-1)
  case 'ArrowRight':return stepTime(samples,time,1)
  case 'Home':return samples[0].t
  case 'End':return samples.at(-1)!.t
  case 'o':return onset
  case 'd':return decision
  case ' ':return 'play'
  case 'l':return 'loop'
 }
}
