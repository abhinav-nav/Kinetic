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
