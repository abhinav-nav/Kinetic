import {blocks,homes,overlap,policy,tracker,type Pixels,type Sample} from './engine.ts'
import {cap,type Block} from './domain.ts'

export type Condition='missing'|'multiple'|'outside'|'aligned'
export type TargetState={condition:Condition,count:number,area:number,home:number}
export type Preflight={
 source:'camera'|'file',sample:Sample,targets:Record<Block,TargetState>,
 exposure:{luma:number,clipped:number,warning:string|null},
 stableMs:number,phase:'ready'|'preview'|'steady'|'adjust'|'frozen',message:string
}

function inspectLight({width,height,data}:Pixels){
 // Sparse, regular sampling of the corrected work surface. A white paper mat
 // is intentionally bright, so warnings cannot block an otherwise valid take.
 let sum=0,n=0,hot=0
 for(let y=1;y<height;y+=4)for(let x=1;x<width;x+=4){
  const p=4*(y*width+x),v=(54*data[p]+183*data[p+1]+19*data[p+2])/256
  sum+=v;n++
  if(v>=253)hot++
 }
 const luma=Math.round(sum/n),clipped=Math.round(hot/n*100)
 const warning=luma<55?'Very dark surface. Add diffuse light if a block is missing.':
  clipped>=70?'Bright highlights. Check for glare on the blocks.':null
 return {luma,clipped,warning}
}
function targetStatus(sample:Sample,k:Block,count:number):TargetState{
 const box=sample[k]
 const home=box?overlap(box,homes[k]):0
 return {condition:count>1?'multiple':!box?'missing':home>.75?'aligned':'outside',
  count,area:box?box.w*box.h:0,home}
}
function coaching(targets:Record<Block,TargetState>){
 for(const k of blocks){
  const {condition,count,area}=targets[k]
  if(condition==='multiple')return 'Found '+count+' '+k+' candidates. Remove other '+k+' items from the mat.'
  if(condition==='missing')return cap(k)+' block not detected. Uncover it and check color, size and lighting.'
  if(condition==='outside')return area>homes[k].w*homes[k].h/.75
   ?cap(k)+' block is too large for its start zone. Check the camera scale or use a smaller piece.'
   :'Center the '+k+' block inside '+(k==='red'?'R1':'G1')+'. Adjust mat corners if the guides are offset.'
 }
 return ''
}
export function createPreflight(width:number,height:number,source:'camera'|'file'){
 const detect=tracker(width,height)
 let anchor:Sample|null=null,lastMedia=-1,lastAdvance=-1,lastWall=-1
 // mediaMs is the media clock, wallMs is monotonic elapsed browser time.
 // A paused file gives a single useful preview, never evidence of stability.
 return (pixels:Pixels,mediaMs:number,wallMs:number):Preflight=>{
  if(!Number.isFinite(mediaMs)||!Number.isFinite(wallMs))throw Error('Invalid preview clock')
  const counts={red:0,green:0},sample=detect(pixels,mediaMs,counts)
  const targets={red:targetStatus(sample,'red',counts.red),green:targetStatus(sample,'green',counts.green)}
  const exposure=inspectLight(pixels)
  if(mediaMs<lastMedia||mediaMs-lastMedia>policy.gap||wallMs<lastWall||wallMs-lastWall>policy.gap)anchor=null
  if(mediaMs!==lastMedia||lastAdvance<0||wallMs<lastWall)lastAdvance=wallMs
  lastWall=wallMs;lastMedia=mediaMs
  const output=(phase:Preflight['phase'],message:string,stableMs=0):Preflight=>({sample,targets,exposure,source,phase,message,stableMs})
  if(source==='camera'&&wallMs-lastAdvance>policy.gap){
   anchor=null
   return output('frozen','Camera clock stalled. Reconnect the camera or close other apps using it.')
  }
  const issue=coaching(targets)
  if(issue){anchor=null;return output('adjust',issue)}
  if(source==='file')return output('preview','Both blocks align in the opening frame. Stability is checked during playback.')
  if(!anchor||blocks.some(k=>{
   const a=anchor![k]!,b=sample[k]!
   return Math.hypot((b.x-a.x)/a.w,(b.y-a.y)/a.h)>.16
  }))anchor=sample
  const stableMs=Math.floor(mediaMs-anchor.t)
  return stableMs>=policy.minStart
   ?output('ready','Both blocks are stable. Keep them still until tracking starts.',stableMs)
   :output('steady','Hold both blocks still for the starting check.',stableMs)
 }
}
export function canStartLive(check:Preflight|null,mediaMs:number){
 return check?.source==='camera'&&check.phase==='ready'&&mediaMs>=check.sample.t&&mediaMs-check.sample.t<=policy.gap
}


export type Clip='clean'|'detour'|'bump'
export async function recognizeClip(file:Blob,refs:Record<Clip,string>):Promise<Clip|null>{
 // Avoid reading long operator recordings into memory. The bundled examples
 // are small. Compare the actual distributed bytes, independent of name.
 if(file.size>1024*1024)return null
 for(const clip of ['clean','detour','bump'] as const){
  const response=await fetch(refs[clip])
  if(!response.ok)throw Error('Example unavailable')
  const source=new Uint8Array(await response.arrayBuffer())
  if(source.length!==file.size)continue
  const data=new Uint8Array(await file.arrayBuffer())
  if(source.every((b,i)=>b===data[i]))return clip
 }
 return null
}
