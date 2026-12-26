import {useEffect,useRef,useState} from 'react'
import {Pause,Play} from 'lucide-react'

const tau=2*Math.PI
const {sin,cos}=Math
// Orthographic projection of a moving ring of cross sections. Each section
// has two independent basis vectors in 3D, projected onto the canvas plane.
function trace(ctx:CanvasRenderingContext2D,phase:number,pitch:number,yaw:number){
 const sections=92
 const tilt=.645+.14*sin(phase*.71)+pitch,turn=-.35+.19*sin(phase*.53)+yaw
 const ca=cos(tilt),sa=sin(tilt),ct=cos(turn),st=sin(turn)
 const curve=.397+.075*sin(phase*.86)
 const width=.53-.065*cos(phase),depth=.382+.061*cos(phase)
 const project=(x:number,y:number,z:number)=>{
  const v=y*ca-z*sa
  return [x*ct-v*st,x*st+v*ct]
 }
 ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height)
 const scale=Math.min(ctx.canvas.width/3.85,ctx.canvas.height/3.32)
 const paths=[]
 let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity
 for(let i=0;i<sections;i++){
  const t=(i+.32*sin(phase*1.4))*tau/sections
  const x=cos(t),y=sin(t)
  const a=.3*sin(t*2+phase)+t*1.5+phase*.36
  const [cx,cy]=project(x,y,curve*sin(2*t+.32+phase))
  const [ux,uy]=project(x*width*cos(a),y*width*cos(a),width*sin(a))
  const [vx,vy]=project(-x*depth*sin(a),-y*depth*sin(a),depth*cos(a))
  const rx=Math.hypot(ux,vx),ry=Math.hypot(uy,vy)
  left=Math.min(left,cx-rx);right=Math.max(right,cx+rx)
  top=Math.min(top,cy-ry);bottom=Math.max(bottom,cy+ry)
  paths.push({cx,cy,ux,uy,vx,vy})
 }
 // Keep the optical centre steady as the leading edge changes position.
 const z=Math.min(scale*1.2,ctx.canvas.width*.968/(right-left),ctx.canvas.height*.965/(bottom-top))
 ctx.save()
 ctx.translate((ctx.canvas.width-(right+left)*z)*.5,(ctx.canvas.height-(top+bottom)*z)*.5)
 ctx.scale(z,z)
 ctx.lineWidth=.0126
 ctx.strokeStyle='#050505'
 for(const {cx,cy,ux,uy,vx,vy} of paths){
  ctx.beginPath()
  ctx.save()
  ctx.transform(ux,uy,vx,vy,cx,cy)
  ctx.arc(0,0,1,0,tau)
  ctx.restore()
  ctx.stroke()
 }
 ctx.restore()
}

export function Orbit(){
 const canvas=useRef<HTMLCanvasElement>(null)
 const [paused,stop]=useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches)
 const frozen=useRef(paused)
 const wake=useRef(()=>{})
 useEffect(()=>{frozen.current=paused;wake.current()},[paused])
 useEffect(()=>{
  const el=canvas.current!,ctx=el.getContext('2d')
  if(!ctx)return
  let id=0,t0=0,phase=0,x=0,y=0,u=0,v=0,inView=true,dirty=true
  function start(){if(!id&&inView&&!document.hidden)id=requestAnimationFrame(render)}
  function render(t:number){
   id=0
   if(!inView||document.hidden)return
   const dt=t0?Math.min(64,t-t0):0
   if(dt<30&&t0&&!dirty){start();return}
   t0=t
   if(!frozen.current){
    phase+=dt*.000235
    x+=(u-x)*.085;y+=(v-y)*.085
   }
   trace(ctx!,phase,y,x)
   dirty=false
   if(!frozen.current)start()
  }
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
  const update=()=>stop(reduced.matches)
  const resize=new ResizeObserver(()=>{
   const ratio=Math.min(window.devicePixelRatio||1,2)
   el.width=Math.round(el.clientWidth*ratio);el.height=Math.round(el.clientHeight*ratio)
   dirty=true
   if(!inView||frozen.current)trace(ctx!,phase,y,x)
   else start()
  })
  resize.observe(el)
  const intersection=new IntersectionObserver(([e])=>{inView=e.isIntersecting;start()})
  intersection.observe(el)
  const move=(e:PointerEvent)=>{
   if(e.pointerType==='touch'||frozen.current)return
   const r=el.getBoundingClientRect()
   u=(e.clientX-r.left-r.width/2)/r.width*.82;v=(e.clientY-r.top-r.height/2)/r.height*.78
  }
  function reset(){u=v=0}
  wake.current=start
  reduced.addEventListener('change',update)
  document.addEventListener('visibilitychange',start)
  el.addEventListener('pointermove',move);el.addEventListener('pointerleave',reset)
  return ()=>{
   cancelAnimationFrame(id);resize.disconnect();intersection.disconnect()
   document.removeEventListener('visibilitychange',start)
   reduced.removeEventListener('change',update)
   el.removeEventListener('pointermove',move);el.removeEventListener('pointerleave',reset)
  }
 },[])
 return <div className="orbit">
   <canvas ref={canvas} role="img" aria-label="A continuous twisting loop drawn with ninety-two black elliptical sections"/>
   <button className="orbit-toggle" aria-label={paused?'Animate sculpture':'Pause sculpture'} onClick={()=>stop(!paused)}>
     {paused?<Play size={14} fill="currentColor"/>:<Pause size={14} fill="currentColor"/>}
   </button>
 </div>
}
