// Fixed-reference image registration. No detected boxes, task or recorded
// trajectory enter this estimator. Positions below are in 640 x 360 pixels.
import {policy,type Pixels} from './engine.ts'

const W=320,H=180,R=5,S=10,L=2*R+1,N=L*L,diameter=2*S+1
export const shiftThresholdPx=8,shiftDurationMs=200
type Point={x:number,y:number}
type Landmark=Point&{patch:Float32Array}
type Match=Point&{dx:number,dy:number}
export type Registration={matches:number,inliers:number,offset:{x:number,y:number,px:number}|null}
export type RegistrationSummary={
 version:'translation-1',state:'stable'|'shift'|'transient'|'unknown',
 landmarks:number,measured:number,comparisons:number,peakPx:number|null,peakAt:number|null,
 onset:number|null,durationMs:number
}
function grayscale({data,width,height}:Pixels){
 const out=new Uint8Array(W*H)
 // The archived formats are 320x180 and 640x360. Box filter before decimation.
 if(!((width===W&&height===H)||(width===2*W&&height===2*H)))return out
 const step=width/W
 const luma=(i:number)=>data[i]*77+data[i+1]*150+data[i+2]*29
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const k=(y*width+x)*step*4
  out[y*W+x]=step===1?luma(k)>>8:(luma(k)+luma(k+4)+luma(k+width*4)+luma(k+width*4+4))>>10
 }
 return out
}
function reference(a:Uint8Array){
 // Strongest two-dimensional gradient in each tile prevents a single detailed
 // object or a straight edge from dominating the set of landmarks.
 const points:Landmark[]=[]
 for(let row=0;row<5;row++)for(let col=0;col<8;col++){
  let score=0,x=0,y=0
  for(let v=Math.max(R+S,row*36);v<Math.min(H-R-S,(row+1)*36);v+=2)
  for(let u=Math.max(R+S,col*40);u<Math.min(W-R-S,(col+1)*40);u+=2){
   let xx=0,xy=0,yy=0
   for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++){
    const p=(v+j)*W+u+i,gx=a[p+1]-a[p-1],gy=a[p+W]-a[p-W]
    xx+=gx*gx;yy+=gy*gy;xy+=gx*gy
   }
   const eigen=(xx+yy-Math.sqrt((xx-yy)**2+4*xy*xy))/2
   if(eigen>score){score=eigen;x=u;y=v}
  }
  if(score<4800||points.some(p=>(p.x-x)**2+(p.y-y)**2<100))continue
  const patch=new Float32Array(N)
  let mean=0,k=0,energy=0
  for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){
   const g=a[(y+dy)*W+x+dx]
   patch[k++]=g;mean+=g/N
  }
  for(let i=0;i<N;i++){patch[i]-=mean;energy+=patch[i]**2}
  if(energy<N*8**2)continue
  const scale=Math.sqrt(energy)
  for(let i=0;i<N;i++)patch[i]/=scale
  points.push({x,y,patch})
 }
 return points
}
function correlate(a:Uint8Array,{x,y,patch}:Landmark,scores:Float32Array):Match|null{
 let best=-1,bx=0,by=0,index=0
 for(let dy=-S;dy<=S;dy++)for(let dx=-S;dx<=S;dx++){
  let sum=0,ss=0,dot=0,k=0
  for(let j=-R;j<=R;j++){
   const start=(y+j+dy)*W+x+dx-R
   for(let p=start;p<start+L;p++){
    const f=a[p]
    sum+=f;ss+=f*f;dot+=patch[k++]*f
   }
  }
  const energy=ss-sum*sum/N
  const score=energy>=N*6**2?dot/Math.sqrt(energy):-1
  scores[index++]=score
  if(score>best){best=score;bx=dx;by=dy}
 }
 if(best<.80)return null
 // Reject repeated patterns with nearly equal competing peaks.
 index=0
 for(let dy=-S;dy<=S;dy++)for(let dx=-S;dx<=S;dx++){
  if(scores[index++]>best-.07&&(dx-bx)**2+(dy-by)**2>4)return null
 }
 return {x,y,dx:bx,dy:by}
}
function median(a:number[]){
 a.sort((x,y)=>x-y)
 const m=a.length>>1
 return a.length%2?a[m]:(a[m-1]+a[m])/2
}
function consensus(matches:Match[]):Registration{
 let group:Match[]=[]
 for(const a of matches){
  const agree=matches.filter(b=>(a.dx-b.dx)**2+(a.dy-b.dy)**2<=2)
  if(agree.length>group.length)group=agree
 }
 const result:Registration={matches:matches.length,inliers:group.length,offset:null}
 if(group.length<4||group.length<.6*matches.length)return result
 const quadrants=new Set(group.map(m=>Number(m.x>=W/2)+2*Number(m.y>=H/2)))
 const xs=group.map(m=>m.x),ys=group.map(m=>m.y)
 if(quadrants.size<3||Math.max(...xs)-Math.min(...xs)<W*.28||Math.max(...ys)-Math.min(...ys)<H*.25)return result
 const x=2*median(group.map(m=>m.dx)),y=2*median(group.map(m=>m.dy))
 result.offset={x,y,px:Math.round(Math.hypot(x,y)*10)/10}
 return result
}
export function registerBackground(first:Pixels){
 const points=reference(grayscale(first)),scores=new Float32Array(diameter*diameter)
 return {
  landmarks:points.length,
  measure(image:Pixels){
   const a=grayscale(image),matches:Match[]=[]
   for(const p of points){
    const m=correlate(a,p,scores)
    if(m)matches.push(m)
   }
   return consensus(matches)
  }
 }
}

export function summarizeRegistration(landmarks:number,trace:{sample:{t:number},background:Registration|null}[]):RegistrationSummary{
 let measured=0,peakPx:number|null=null,peakAt:number|null=null
 let blind:number|null=null,missingRun=false
 let start:number|null=null,first:number|null=null,onset:number|null=null,durationMs=0
 // Frame zero is the reference, so never credit it as a successful match.
 for(let i=1;i<trace.length;i++){
  const {sample:{t},background}=trace[i]
  const px=background?.offset?.px
  if(px!==undefined){
   blind=null
   measured++
   if(peakPx===null||px>peakPx){peakPx=px;peakAt=t}
  }else{
   blind??=t
   if(t-blind>=400)missingRun=true
  }
  if(px===undefined||px<shiftThresholdPx){start=null;continue}
  if(start===null||t-trace[i-1].sample.t>policy.gap)start=t
  first??=start
  durationMs=Math.max(durationMs,t-start)
  if(t-start>=shiftDurationMs)onset??=start
 }
 const comparisons=Math.max(0,trace.length-1)
 const state=onset!==null?'shift':first!==null?'transient':!measured||missingRun||measured<comparisons*.7?'unknown':'stable'
 return {version:'translation-1',state,landmarks,measured,comparisons,peakPx,peakAt,onset:onset??first,durationMs}
}
