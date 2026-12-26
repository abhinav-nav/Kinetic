import {other,opposite,type Block,type Bin,type Status,type Task} from './domain.ts'
export type Box={x:number,y:number,w:number,h:number}
export type Sample={t:number,red:Box|null,green:Box|null}
export type Result={status:Status,at:number,onset:number,reason:string}
export const blocks=['red','green'] as const
export const bins: Record<Bin,Box>={blue:{x:.77,y:.275,w:.265,h:.355},gold:{x:.77,y:.739,w:.265,h:.355}}
export const homes:Record<Block,Box>={red:{x:.204,y:.285,w:.122,h:.2},green:{x:.204,y:.721,w:.122,h:.2}}
export const policy={version:'1.0',missing:600,dwell:500,move:200,timeout:12000,minStart:400,gap:320,minOverlap:.8}
const dist=(a:Box,b:Box)=>Math.hypot((a.x-b.x)/b.w,(a.y-b.y)/b.h)
export const displaced=(a:Box,b:Box)=>dist(a,b)>.42
export function rescaled(a:Box,b:Box){
 const area=(a.w*a.h)/(b.w*b.h)
 return area<.48||area>1.85
}
export function overlap(a:Box,b:Box){
 const axis=(x:number,u:number,y:number,v:number)=>Math.max(0,Math.min(x+u/2,y+v/2)-Math.max(x-u/2,y-v/2))
 return axis(a.x,a.w,b.x,b.w)*axis(a.y,a.h,b.y,b.h)/(a.w*a.h)
}
export function finalFrame(s:Sample,t:Task){
 const b=s[t.object]
 return !!b && overlap(b,bins[t.bin])>=policy.minOverlap
}
export function evaluate(samples:Sample[],task:Task,finished=false):Result{
 const target=task.object,extra=other(target)
 let first=-1,armed=false,missing=-1,move=-1,dwell=-1,zone:Bin|null=null
 let anchor:Box|null=null,last=-1,moved=false
 let start:Record<Block,Box>|null=null
 let t=0
 const result=(status:Status,reason:string,onset=t):Result=>({status,at:t,onset,reason})
 for(const frame of samples){
   t=frame.t
   if(t<=last||!Number.isFinite(t)||t<0||t-last>policy.gap)return result('review','Capture clock gap. Repeat with a steady frame rate.')
   last=t
   if(t>=policy.timeout)return result('review','The transfer did not finish within 12 seconds.')
   if(!frame.red||!frame.green){
    if(missing<0)missing=t
    if(!armed)first=-1
    move=dwell=-1;anchor=null
    if(t-missing>=policy.missing)return result('review','A block disappeared for 600 ms. Clear the view.',missing)
    continue
   }
   if(missing>=0&&t-missing>=policy.missing)return result('review','Visibility gap during transfer.',missing)
   missing=-1
   const a=frame[target]!,b=frame[extra]!
   if(!armed){
    if(!blocks.every(k=>overlap(frame[k]!,homes[k])>.75)){first=-1;continue}
    if(first<0||!start||blocks.some(k=>dist(frame[k]!,start![k])>.16)){
     first=t;start={red:frame.red,green:frame.green}
    }
    if(t-first>=policy.minStart)armed=true
    continue
   }
   if(blocks.some(k=>rescaled(frame[k]!,start![k]!)))return result('review','Object scale changed. Check camera position or occlusion.')
   const changed=displaced(a,start![target])
   if(displaced(b,start![extra])){
    if(move<0)move=t
    dwell=-1;anchor=null
    if(t-move>=policy.move)return changed||moved?result('review','Both blocks moved during one transfer.',move):result('block','The '+extra+' block moved while '+target+' stayed home.',move)
    continue
   }
   move=-1
   moved ||= changed
   const destination=([task.bin,opposite(task.bin)] as Bin[]).find(k=>overlap(a,bins[k])>=policy.minOverlap)
   if(!moved||!destination){dwell=-1;anchor=null;continue}
   if(!anchor||destination!==zone||dist(a,anchor)>.15){
    anchor=a;zone=destination;dwell=t;continue
   }
   if(t-dwell>=policy.dwell){
    if(destination!==task.bin)return result('bin','The '+target+' block settled in '+destination+' instead of '+task.bin+'.',dwell)
    return result('ready','Target settled in '+destination+' for 500 ms. The other block stayed home.',dwell)
   }
 }
 if(finished)return result('review',armed?'Recording ended before a stable placement.':'Start positions were never confirmed.')
 return armed?result('running','Move the '+target+' block to '+task.bin+'.'):result('waiting','Hold both blocks still in their outlines for 400 ms.')
}

// Color labels come exclusively from pixel measurements. Keep components separate
// so two distant red objects cannot average into a fictitious bin placement.
export type Pixels={data:Uint8ClampedArray,width:number,height:number}
export function tracker(width:number,height:number){
 const n=width*height, map=new Uint8Array(n), queue=new Int32Array(n)
 return (image:Pixels,t:number,counts?:Record<Block,number>):Sample=>{
  if(image.width!==width||image.height!==height)throw Error('Camera changed resolution')
  const {data}=image
  for(let i=0,j=0;i<n;i++,j+=4){
   const r=data[j],g=data[j+1],b=data[j+2]
   map[i]=r>75&&r-g>40&&r-b>32&&g<r*.7&&Math.abs(g-b)<r*.42?1:
     g>65&&g-r>25&&g-b>15&&r<g*.76&&b<g*.88?2:0
  }
  const choices:Box[][]=[[],[],[]]
  function take(q:number,c:number,end:number){
   if(map[q]===c){map[q]=0;queue[end++]=q}
   return end
  }
  for(let i=0;i<n;i++){
   const c=map[i]
   if(!c)continue
   let x0=width,x1=0,y0=height,y1=0
   let end=1
   queue[0]=i;map[i]=0
   for(let at=0;at<end;at++){
    const p=queue[at],x=p%width,y=(p/width)|0
    x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1)
    if(x>0)end=take(p-1,c,end)
    if(x+1<width)end=take(p+1,c,end)
    if(y>0)end=take(p-width,c,end)
    if(y+1<height)end=take(p+width,c,end)
   }
   const w=x1-x0+1,h=y1-y0+1
   if(end/n<.002||end/n>.06||end/(w*h)<.5||w/h<.52||w/h>1.85)continue
   choices[c].push({x:(x0+x1+1)/2/width,y:(y0+y1+1)/2/height,w:w/width,h:h/height})
  }
  if(counts){counts.red=choices[1].length;counts.green=choices[2].length}
  return {t,red:choices[1].length===1?choices[1][0]:null,green:choices[2].length===1?choices[2][0]:null}
 }
}

