// Render the print-ready mat itself, including its type, dashed outlines and
// colored zones. Generate the recorded measurement before JPEG compression.
import {createCanvas,loadImage} from '@napi-rs/canvas'
import {readFileSync} from 'node:fs'
import {blocks,homes,bins,tracker,evaluate,type Sample} from '../src/engine.ts'
import type {Task} from '../src/domain.ts'
import type {AuditInput} from '../src/forensics.ts'

export const profiles={
 'Fixed mat':'stable','Two-pixel jitter':'stable','Exposure ramp':'stable',
 'Moving foreground':'stable','Local glare':'stable',
 'Horizontal translation':'shift','Diagonal translation':'shift','Slow drift':'shift',
 'One-frame jump':'transient','Blank mat':'unknown',
 'Repeated pattern':'unknown','Outside search':'unknown','Split motion':'unknown'
} as const
export type Condition=keyof typeof profiles
const W=640,H=360
let mat:ReturnType<typeof loadImage>|undefined
function printArea(){
 const svg=readFileSync(new URL('../public/station.svg',import.meta.url),'utf8')
 return mat??=loadImage(Buffer.from(svg.replace('viewBox="0 0 297 210" width="297mm" height="210mm"',
  'viewBox="12.5 28.5 272 153" width="640" height="360"')))
}
function offset(condition:Condition,i:number){
 if(condition==='Two-pixel jitter')return [i%3-1,1-i%2]
 if(i<7)return [0,0]
 if(condition==='Horizontal translation')return [12,0]
 if(condition==='Diagonal translation')return [-10,8]
 if(condition==='Slow drift')return [Math.min((i-6)*2,14),0]
 if(condition==='One-frame jump'&&i===9)return [10,0]
 if(condition==='Outside search')return [38,26]
 return [0,0]
}
export type Extension='Settled'|'Jitter'|'Exit'|'Exit and return'|'Second action'|'Brief loss'|'Late occlusion'|'Last frame exit'
export async function makeSequence(condition:Condition,task:Task={object:'red',bin:'blue'},extension?:Extension){
 const bg=await printArea(),canvas=createCanvas(W,H),ctx=canvas.getContext('2d')
 const reader=createCanvas(W,H).getContext('2d')
 const detect=tracker(W,H),samples:Sample[]=[],frames:string[]=[]
 for(let i=0;i<=(extension?26:18);i++){
  const [x,y]=offset(condition,i)
  ctx.fillStyle='#f9f9f9';ctx.fillRect(0,0,W,H)
  if(condition==='Repeated pattern'){
   ctx.fillStyle='#777'
   for(let v=0;v<H;v+=12)for(let u=0;u<W;u+=12)ctx.fillRect(u,v,6,6)
  }else if(condition==='Split motion'&&i>=7){
   ctx.drawImage(bg,0,0,W/2,H,12,0,W/2,H)
   ctx.drawImage(bg,W/2,0,W/2,H,W/2-12,0,W/2,H)
  }else if(condition!=='Blank mat')ctx.drawImage(bg,x,y)
  if(condition==='Moving foreground'){
   ctx.fillStyle='#808080'
   ctx.fillRect(220+i*10,48,84,250)
   ctx.fillStyle='#353535'
   ctx.fillRect(232+i*10,54,28,30)
  }
  if(condition==='Local glare'){
   ctx.fillStyle='rgba(255,255,255,.9)'
   ctx.beginPath();ctx.arc(260+i*11,177,58,0,2*Math.PI);ctx.fill()
  }
  for(const k of blocks){
   const start=homes[k],end=bins[task.bin]
   const p=k===task.object?Math.min(1,Math.max(0,(i-6)/4)):0
   let bx=W*(start.x+(end.x-start.x)*p)
   const by=H*(start.y+(end.y-start.y)*p)
   if(extension&&i>=17){
    if(extension==='Jitter')bx+=(i%3-1)*3
    if(k===task.object){
     if(extension==='Late occlusion'||(extension==='Brief loss'&&i===19))continue
     if(extension==='Exit'||extension==='Exit and return'&&i<=21||extension==='Last frame exit'&&i===26)bx-=140
    }else if(extension==='Second action')bx+=Math.min(5,i-16)*19
   }
   ctx.fillStyle=k==='red'?'#d02b26':'#198347'
   ctx.fillRect(Math.round(bx)-25+x,Math.round(by)-25+y,50,50)
  }
  if(condition==='Exposure ramp'){
   ctx.fillStyle='rgba(0,0,0,'+(i*.016)+')';ctx.fillRect(0,0,W,H)
  }
  // A changing border prevents a bit-identical frame hold. It is outside the
  // search area and never included among reference points.
  ctx.fillStyle='rgb('+(i*11%256)+',98,98)';ctx.fillRect(0,0,8,8)
  samples.push(detect(ctx.getImageData(0,0,W,H),i*100))
  frames.push(canvas.toDataURL('image/jpeg',.68))
 }
 const command={text:task.object+' to '+task.bin,source:'Local' as const,task}
 // Simulated only. This helper never saves a record to the station.
 const input:AuditInput={origin:'test',command,id:condition,samples,frames,result:evaluate(samples,task,true)}
 return {input,read:async(i:number)=>{
  reader.drawImage(await loadImage(frames[i]),0,0)
  return reader.getImageData(0,0,W,H)
 }}
}
