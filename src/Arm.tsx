import {useEffect,useRef,useState} from 'react'
import * as T from 'three'
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type {TrajectoryEpisode as Episode} from './trajectoryAudit.ts'
import {connected,pose,rig} from './desk.ts'
import {RotateCcw} from 'lucide-react'

const PI=Math.PI
function build(canvas:HTMLCanvasElement,e:Episode,source:'action'|'state'){
 const gl=canvas.getContext('webgl2',{antialias:true,alpha:true})
 if(!gl)return null
 const renderer=new T.WebGLRenderer({canvas,context:gl,antialias:true,alpha:true})
 renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.8))
 renderer.shadowMap.enabled=true
 renderer.shadowMap.type=T.PCFSoftShadowMap
 const scene=new T.Scene(),camera=new T.OrthographicCamera()
 const at=(p:T.Object3D,n:T.Object3D,x=0,y=0,z=0)=>{p.add(n);n.position.set(x,y,z);return n}
 const group=(p:T.Object3D,x=0,y=0,z=0)=>at(p,new T.Group(),x,y,z)
 const paint=(color:number,metalness=.15,roughness=.42)=>new T.MeshStandardMaterial({color,metalness,roughness})
 const shell=paint(0xf6f6f4),white=paint(0xffffff,.1),metal=paint(0x949aa2,.62),dark=paint(0x292d34,.24),black=paint(0x101316),orange=paint(0xff581b,.06)
 function piece(p:T.Object3D,g:T.BufferGeometry,m:T.Material,x:number,y:number,z:number){
  const mesh=new T.Mesh(g,m)
  mesh.castShadow=true;mesh.receiveShadow=true
  at(p,mesh,x,y,z)
  return mesh
 }
 const box=(p:T.Object3D,m:T.Material,a:number,b:number,c:number,x:number,y:number,z:number,r=.015)=>
  piece(p,new RoundedBoxGeometry(a,b,c,2,r),m,x,y,z)
 function ring(p:T.Object3D,m:T.Material,r:number,h:number,x:number,y:number,z:number,top=r){
  return piece(p,new T.CylinderGeometry(top,r,h,48),m,x,y,z)
 }
 function pivot(p:T.Object3D,size:number){
  const core=group(p);core.rotation.x=PI/2;core.scale.setScalar(size)
  ring(core,dark,.223,.505,0,0,0)
  ring(core,shell,.244,.39,0,0,0)
  for(const s of [-1,1]){
   const side=group(core)
   side.rotation.x=s<0?PI:0
   ring(side,metal,.221,.02,0,.205,0)
   ring(side,black,.211,.057,0,.237,0)
   ring(side,orange,.202,.014,0,.263,0)
   ring(side,metal,.183,.016,0,.272,0)
   ring(side,dark,.17,.019,0,.282,0)
   ring(side,black,.105,.008,0,.294,0)
   ring(side,metal,.072,.008,0,.298,0)
   for(let i=0;i<8;i++){
    const a=i*PI/4
    ring(side,metal,.011,.01,.139*Math.cos(a),.298,.139*Math.sin(a))
   }
  }
 }
 const pedestal=group(scene)
 box(pedestal,dark,.93,.058,.84,0,.035,0,.025)
 for(const i of [-1,1])for(const j of [-1,1])ring(pedestal,metal,.038,.03,i*.38,.07,j*.33)
 ring(pedestal,black,.394,.112,0,.105,0,.362)
 ring(pedestal,metal,.359,.026,0,.173,0)
 ring(pedestal,shell,.36,.197,0,.281,0,.31)
 ring(pedestal,dark,.312,.066,0,.412,0)
 ring(pedestal,orange,.317,.023,0,.44,0)
 const waist=group(pedestal)
 ring(waist,metal,.31,.025,0,.466,0)
 ring(waist,shell,.31,.181,0,.565,0,.248)
 box(waist,shell,.42,.25,.416,0,.66,0,.08)
 const upper=group(waist,0,rig.base)
 pivot(upper,1)
 function link(p:T.Object3D,len:number,thick:number){
  const bar=group(p)
  box(bar,dark,len-.14,.27*thick,.29*thick,len/2,0,0,.063)
  box(bar,white,len-.28,.354*thick,.365*thick,len/2,0,0,.08)
  for(const side of [-1,1]){
   box(bar,shell,len-.43,.24*thick,.019,len/2,.018,side*.18*thick,.008)
   for(let j=0;j<3;j++)box(bar,dark,.029,.114*thick,.014,len*.32+j*.054,0,side*(.18*thick+.012),.004).rotation.z=-.25
  }
  for(const x of [len*.68,len*.714])box(bar,x===len*.68?dark:orange,.036,.361*thick,.37*thick,x,0,0,.014)
  const points=[[.06,-.07,-.17],[.215,-.236,-.17],[len*.52,-.235,-.17],[len-.23,-.195,-.158],[len-.02,-.09,-.11]]
  const curve=new T.CatmullRomCurve3(points.map(([x,y,z])=>new T.Vector3(x,y*thick,z*thick)))
  piece(bar,new T.TubeGeometry(curve,22,.027*thick,8,false),black,0,0,0)
 }
 link(upper,rig.upper,1)
 const fore=group(upper,rig.upper)
 pivot(fore,.88);link(fore,rig.fore,.75)
 const wrist=group(fore,rig.fore)
 pivot(wrist,.66)
 ring(wrist,black,.133,.113,0,-.179,0)
 ring(wrist,metal,.15,.048,0,-.248,0)
 ring(wrist,orange,.151,.028,0,-.287,0)
 box(wrist,dark,.348,.134,.224,0,-.367,0,.031)
 box(wrist,metal,.274,.042,.153,0,-.45,0)
 for(const s of [-1,1]){
  box(wrist,black,.065,.18,.121,s*.113,-.536,0)
  box(wrist,metal,.047,.111,.141,s*.154,-.497,0)
  box(wrist,dark,.042,.085,.126,s*.091,-rig.tool+.0425,0)
 }
 const hemi=new T.HemisphereLight(0xfffcf6,0xb1bdc9,1.89);scene.add(hemi)
 const key=new T.DirectionalLight(0xfffdfb,2.17)
 key.position.set(-2,6,3);key.castShadow=true
 Object.assign(key.shadow.camera,{left:-3.9,right:3.9,top:4,bottom:-4,near:.1,far:18})
 key.shadow.mapSize.set(1024,1024);key.shadow.bias=-.00035;key.shadow.normalBias=.009
 scene.add(key)
 const rim=new T.DirectionalLight(0xe1edff,1.64);rim.position.set(2,3,-4);scene.add(rim)
 const grid=new T.GridHelper(18,45,0x8d939b,0xaeb2b9)
 grid.material.transparent=true;grid.material.opacity=.4;grid.position.y=-.003
 scene.add(grid)
 const plane=new T.Mesh(new T.PlaneGeometry(24,24),new T.ShadowMaterial({opacity:.16}))
 plane.rotation.x=-PI/2;plane.receiveShadow=true;scene.add(plane)
 const dot=document.createElement('canvas');dot.width=dot.height=128
 const ctx=dot.getContext('2d')!,fade=ctx.createRadialGradient(64,64,0,64,64,64)
 fade.addColorStop(0,'#14161c77');fade.addColorStop(.58,'#14161c27');fade.addColorStop(1,'#19192300')
 ctx.fillStyle=fade;ctx.fillRect(0,0,128,128)
 const texture=new T.CanvasTexture(dot)
 const ao=new T.Mesh(new T.PlaneGeometry(1.98,1.59),new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false}))
 ao.rotation.x=-PI/2;ao.position.y=.002;scene.add(ao)
 const trace=new T.LineBasicMaterial({color:0xf65b19}),point=new T.MeshBasicMaterial({color:0xfc531a})
 const tcp=piece(wrist,new T.SphereGeometry(.036,16,12),point,0,-rig.tool,0)
 tcp.castShadow=false
 const vertices:number[]=[]
 let last:T.Vector3|null=null
 const pts=new T.Group()
 scene.add(pts)
 for(let i=0;i<e.samples.length;i++){
  const s=e.samples[i],v=pose(s[source])
  if(!v){last=null;continue}
  const tip=new T.Vector3(...v.tip)
  const valid=connected(e,i)
  if(valid&&last)vertices.push(...last.toArray(),...v.tip)
  if((!valid||!e.samples[i+1]||e.samples[i+1].frame!==s.frame+1||i%Math.max(5,Math.floor(e.frameCount/50))===0)&&pts.children.length<160)
   piece(pts,new T.SphereGeometry(.018,10,8),point,...v.tip)
  last=tip
 }
 const trail=new T.BufferGeometry();trail.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
 pts.add(new T.LineSegments(trail,trace))
 let angle=.58,tilt=.35,zoom=1
 function draw(){
  const w=canvas.clientWidth,h=canvas.clientHeight
  if(!w||!h)return
  const ratio=w/h,span=Math.max(3.18,3.68/ratio)*zoom
  Object.assign(camera,{top:span/2,bottom:-span/2,left:-ratio*span/2,right:ratio*span/2,near:.01,far:50})
  const target=new T.Vector3(.79,1.19,0)
  camera.position.setFromSphericalCoords(9,PI/2-tilt,angle).add(target)
  camera.lookAt(target);camera.updateProjectionMatrix()
  renderer.render(scene,camera)
 }
 const resize=new ResizeObserver(()=>{renderer.setSize(canvas.clientWidth,canvas.clientHeight,false);draw()})
 resize.observe(canvas)
 let drag:{x:number,y:number}|undefined
 function down(ev:PointerEvent){if(ev.button!==0)return;drag={x:ev.clientX,y:ev.clientY};canvas.setPointerCapture(ev.pointerId)}
 function move(ev:PointerEvent){
  if(!drag)return
  angle-=(ev.clientX-drag.x)*.01;tilt=Math.min(1.5,Math.max(.05,tilt+(ev.clientY-drag.y)*.008))
  drag={x:ev.clientX,y:ev.clientY};draw()
 }
 function up(){drag=undefined}
 function keydown(ev:KeyboardEvent){
  switch(ev.key){
   case 'ArrowLeft':angle-=.15;break
   case 'ArrowRight':angle+=.15;break
   case 'ArrowUp':tilt=Math.min(1.5,tilt+.1);break
   case 'ArrowDown':tilt=Math.max(.05,tilt-.1);break
   default:return
  }
  ev.preventDefault();ev.stopPropagation();draw()
 }
 canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move)
 canvas.addEventListener('lostpointercapture',up);canvas.addEventListener('keydown',keydown)
 function update(index:number){
  const v=pose(e.samples[index][source])
  pedestal.visible=!!v
  if(v){waist.rotation.y=v.yaw;upper.rotation.z=v.shoulder;fore.rotation.z=v.elbow;wrist.rotation.z=-(v.shoulder+v.elbow)}
  draw()
 }
 function reset(){angle=.58;tilt=.35;zoom=1;draw()}
 function dispose(){
  resize.disconnect();canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointermove',move)
  canvas.removeEventListener('lostpointercapture',up);canvas.removeEventListener('keydown',keydown)
  scene.traverse(o=>{
   if(o instanceof T.Mesh||o instanceof T.Line||o instanceof T.LineSegments){
    o.geometry.dispose()
    for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose()
   }
  })
  key.shadow.dispose();texture.dispose();renderer.dispose()
 }
 return {update,dispose,reset}
}

export default function Arm({episode,index,source,fallback}:{episode:Episode,index:number,source:'action'|'state',fallback:React.ReactNode}){
 const canvas=useRef<HTMLCanvasElement>(null)
 const view=useRef<ReturnType<typeof build>>(null)
 const [failed,fail]=useState(false)
 useEffect(()=>{
  const el=canvas.current
  if(!el)return
  const lost=()=>fail(true)
  el.addEventListener('webglcontextlost',lost)
  try{view.current=build(el,episode,source)}catch{view.current=null}
  if(!view.current)fail(true)
  return ()=>{el.removeEventListener('webglcontextlost',lost);view.current?.dispose();view.current=null}
 },[episode,source,failed])
 useEffect(()=>{view.current?.update(index)},[episode,index,source])
 if(failed)return <>{fallback}</>
 return <>
  <canvas ref={canvas} className="arm-3d" aria-label="Three-axis simulation. Drag or use arrow keys to rotate." role="img" tabIndex={0}/>
  <button aria-label="Reset camera" className="arm-reset" onClick={()=>view.current?.reset()} title="Reset camera"><RotateCcw/></button>
  {!pose(episode.samples[index][source])&&<span className="arm-absent">No compatible pose at this frame</span>}
 </>
}
