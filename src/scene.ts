import {blocks,bins,homes,tracker,type Sample,type Box} from './engine.ts'
import {other,opposite,type Task,type Block} from './domain.ts'
export const motionScenarios={detour:'Hidden detour',clean:'Clean transfer',wrongBin:'Wrong bin',occluded:'Lost visibility',double:'Both moved',cross:'Pass over bin'} as const
// This separate clip exercises the archived continuation after a live Ready.
export const scenarios={...motionScenarios,return:'Exit and return'} as const
export type Scene=keyof typeof scenarios
export const duration=6000
const ease=(v:number)=>Math.max(0,Math.min(1,v))**2*(3-2*Math.max(0,Math.min(1,v)))
const lerp=(a:number,b:number,u:number)=>a+(b-a)*ease(u)
type Style={gain?:number,noise?:number,seed?:number,hue?:number,size?:number,offset?:number}
export function draw(ctx:CanvasRenderingContext2D,scene:Scene,t:number,task:Task,style:Style={}){
 const W=960,H=540
 ctx.save();ctx.scale(ctx.canvas.width/W,ctx.canvas.height/H)
 const round=(x:number,y:number,w:number,h:number,r:number,fill:string|CanvasGradient,stroke?:string)=>{
  ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=fill;ctx.fill()
  if(stroke){ctx.strokeStyle=stroke;ctx.stroke()}
 }
 const shade=(x:number,y:number,w:number,h:number,a:string,b:string)=>{
  const g=ctx.createLinearGradient(x,y,x+w,y+h);g.addColorStop(0,a);g.addColorStop(1,b);return g
 }
 const shadow=(blur=0,dy=0,alpha=.23)=>{ctx.shadowColor='rgba(19,35,42,'+(blur?alpha:0)+')';ctx.shadowBlur=blur*ctx.canvas.width/W;ctx.shadowOffsetY=dy*ctx.canvas.width/W;ctx.shadowOffsetX=dy*.55*ctx.canvas.width/W}
 ctx.fillStyle=shade(0,0,W,H,'#e6e7df','#becac5');ctx.fillRect(0,0,W,H)
 ctx.fillStyle='#92a29e'
 for(let y=15;y<H;y+=24)for(let x=12;x<W;x+=24)ctx.fillRect(x,y,1.7,1.7)
 ctx.lineWidth=2
 for(const [i,b] of Object.values(bins).entries()){
  const x=(b.x-b.w/2)*W,y=(b.y-b.h/2)*H,w=b.w*W,h=b.h*H
  shadow(16,10);round(x-9,y-9,w+18,h+21,23,i?'#ad8029':'#3559a5');shadow()
  round(x-9,y-9,w+18,h+16,22,i?'#f8ce67':'#6f9aff',i?'#ffe296':'#b8d1ff')
  round(x,y,w,h,14,shade(x,y,60,130,i?'#ac751d':'#21438b',i?'#f2be4e':'#4f83dc'))
  round(x+4,y+6,w-8,h-10,11,shade(x,y,w,h,i?'#e2ab3b':'#4272bd',i?'#ffd66c':'#76a6fb'))
  ctx.setLineDash([6,6]);round(x+15,y+17,w-30,h-34,7,'transparent',i?'#ffdc87':'#99bbf4');ctx.setLineDash([])
  ctx.fillStyle=i?'#654b13':'#ebf5ff';ctx.textAlign='center';ctx.font='bold 17px monospace';ctx.fillText(i?'B  /  GOLD':'A  /  BLUE',x+w/2,y+h/2+5)
 }
 for(const k of blocks){
  const x=homes[k].x*W,y=homes[k].y*H
  ctx.setLineDash([7,6]);round(x-62,y-62,124,124,12,'#b6bfba55','#657574aa');ctx.setLineDash([])
  ctx.fillStyle='#667972';ctx.textAlign='center';ctx.font='bold 16px monospace';ctx.fillText(k==='red'?'R1':'G1',x,y+5)
 }
 for(const k of blocks){
  const b=homes[k],dest=bins[scene==='wrongBin'?opposite(task.bin):task.bin]
  let x=b.x,y=b.y
  if(k===task.object){
   const start=scene==='detour'?3950:2200
   x=lerp(b.x,dest.x,(t-start)/1400);y=lerp(b.y,dest.y,(t-start)/1400)-.045*Math.sin(Math.PI*ease((t-start)/1400))
   if(scene==='return'&&t>=4350)x=lerp(dest.x,.45,(t<5100?t-4350:5850-t)/750)
   if(scene==='cross'){
    const wrong=bins[opposite(task.bin)]
    x=lerp(b.x,wrong.x,(t-2200)/1200)
    y=t<3400?lerp(b.y,wrong.y,(t-2200)/1200):lerp(wrong.y,dest.y,(t-3400)/1050)
   }
  }else if(scene==='detour'||scene==='double'){
   const u=t<3200?(t-2200)/800:(3890-t)/690
   x=lerp(b.x,.482,u);y=lerp(b.y,.511,u)
  }
  const size=90*(style.size||1),X=x*W-size/2+(style.offset||0),Y=y*H-size/2
  const red=k==='red'
  shadow(18,10,.32)
  round(X+1,Y+2,size,size,10,red?'#9b2821':'#106043');shadow()
  round(X,Y-4,size,size-3,10,shade(X,Y,size,size,red?'#ff6458':'#44cf94',red?'#d92b23':'#0f9560'))
  round(X+3,Y-1,size-6,size-9,8,'transparent','#ffffff55')
  ctx.fillStyle='#ffffff22'
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
   const xx=X+size*(.27+.23*i),yy=Y-5+size*(.27+.23*j)
   ctx.beginPath();ctx.arc(xx,yy,3,0,Math.PI*2);ctx.fill()
  }
  if(scene==='occluded'&&k===task.object&&t>=2450&&t<3500){
   shadow(14,8);round(X-18,Y-20,size+36,size+38,9,'#586463');shadow()
  }
 }
 ctx.restore()
}
export function simulate(ctx:CanvasRenderingContext2D,scene:Scene,task:Task,style:Style={},step=100){
 const {width:w,height:h}=ctx.canvas,detect=tracker(w,h),list:Sample[]=[]
 let seed=style.seed||73
 for(let t=0;t<=duration;t+=step){
  draw(ctx,scene,t,task,style)
  const img=ctx.getImageData(0,0,w,h)
  if(style.noise||style.gain||style.hue){
   for(let i=0;i<img.data.length;i+=4){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    const noise=(seed/4294967296-.5)*(style.noise||0)
    for(let c=0;c<3;c++)img.data[i+c]=img.data[i+c]*(style.gain??1)+noise+(1-c)*(style.hue??0)
   }
  }
  list.push(detect(img,t))
 }
 return list
}
export function offscreen(){const c=document.createElement('canvas');c.width=320;c.height=180;return c.getContext('2d',{willReadFrequently:true})!}

