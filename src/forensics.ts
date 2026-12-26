// Read-only pixel audit. The stored trace is compared with measurements from
// decoded images and is never used to initialize or correct the fresh tracker.
import type { Take } from './archive.ts'
import {continuity,type ContinuityIssue} from './continuity.ts'
import { blocks, evaluate, policy, tracker, type Box, type Pixels, type Result, type Sample } from './engine.ts'
import { draw } from './scene.ts'
import {registerBackground,summarizeRegistration,shiftThresholdPx,type Registration,type RegistrationSummary} from './registration.ts'
import type { Block, Task } from './domain.ts'

export type AuditLevel = 'consistent' | 'inspect' | 'discrepancy'
export type AuditFrame = {
  background: Registration | null
  sample: Sample
  match: Record<Block, 'aligned' | 'unseen' | 'conflict'>
  drift: Record<Block, number | null>
  support: Record<Block, number | null>
  duplicate: boolean
  gap: boolean
}
export type AuditProfile = {
  name: string
  count: number
  result: Result
}
export type AuditReport = {
  version: 'visual-audit-1'
  continuity?:{recorded:ContinuityIssue|null,decoded:ContinuityIssue|null}
  registration: RegistrationSummary
  id: string
  source: Take['origin']
  level: AuditLevel
  reference: Result
  replay: Result
  profiles: AuditProfile[]
  frames: AuditFrame[]
  findings: { severity: AuditLevel; at: number; reason: string }[]
  conflicts: number
  unobserved: number
  repeatedMs: number
  drift95: number | null
  largestGapMs: number
  stable: number
  abstained: number
  focus: number
}
export type AuditInput = Pick<Take,'id'|'origin'|'result'|'samples'|'command'|'scene'|'frames'>
export function auditSummary(r:AuditReport):NonNullable<Take['audit']>{
  return {version:r.version,level:r.level,drift95:r.drift95,conflicts:r.conflicts,stable:r.stable,total:r.profiles.length,registration:r.registration}
}
type FrameReader = (i: number) => Pixels | Promise<Pixels>
type Options = { signal?: AbortSignal; progress?: (fraction: number) => void }
const round = (n: number) => Math.round(n*1000)/1000

// Fraction of the recorded rectangle filled by the expected chromaticity.
// Normalizing by RGB sum makes this check less sensitive to exposure than
// the station's hard channel thresholds. It is a second consistency signal.
export function colorSupport(image: Pixels, block: Block, box: Box) {
  const { width, height, data } = image
  const x0=Math.max(0,Math.round((box.x-box.w/2)*width))
  const x1=Math.min(width,Math.round((box.x+box.w/2)*width))
  const y0=Math.max(0,Math.round((box.y-box.h/2)*height))
  const y1=Math.min(height,Math.round((box.y+box.h/2)*height))
  let hits=0
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const i=(y*width+x)*4
    const r=data[i],g=data[i+1],b=data[i+2],sum=r+g+b
    if(sum<65)continue
    if(block==='red'?r/sum>.48&&r>1.3*g&&r>1.25*b:g/sum>.385&&g>1.22*r&&g>1.08*b)hits++
  }
  return round(hits/Math.max(1,(x1-x0)*(y1-y0)))
}
function compareBox(stored: Box | null, seen: Box | null, support: number | null) {
  if(!stored||!seen)return { drift:null, match:(!stored&&!seen?'unseen':'conflict') as 'unseen'|'conflict' }
  const drift=Math.hypot((stored.x-seen.x)/stored.w,(stored.y-seen.y)/stored.h)
  const areaRatio=seen.w*seen.h/(stored.w*stored.h)
  const mismatch=drift>.2||areaRatio<.58||areaRatio>1.72||(support!==null&&support<.2)
  return { drift:round(drift), match:(mismatch?'conflict':'aligned') as 'aligned'|'conflict' }
}

function samePixels(data:Uint8ClampedArray,previous:Uint8ClampedArray|null) {
  if(!previous||previous.length!==data.length)return false
  for(let i=0;i<data.length;i++)if(previous[i]!==data[i])return false
  return true
}

// Both thinning phases keep endpoints so one short trace does not lose its
// final observation merely because its frame count is odd.
export function stressProfiles(samples:Sample[],under:Sample[],warm:Sample[],task:Task):AuditProfile[]{
  const phase=(p:number)=>samples.filter((_,i)=>i===0||i===samples.length-1||i%2===p)
  const runs:[string,Sample[]][]=[
    ['−20% light',under], ['Warm cast',warm],
    ['Half rate · even',phase(0)], ['Half rate · odd',phase(1)]
  ]
  return runs.map(([name,trace])=>({name,count:trace.length,result:evaluate(trace,task,true)}))
}
function checkAbort(signal?:AbortSignal){
  if(signal?.aborted)throw new DOMException('Audit cancelled','AbortError')
}
export async function auditPixels(take:AuditInput,read:FrameReader,opts:Options={}):Promise<AuditReport>{
  const {samples,command,result:reference}=take
  if(!samples.length||samples.length>320)throw Error('Invalid number of observations.')
  const frames:AuditFrame[]=[],under:Sample[]=[],warm:Sample[]=[],drifts:number[]=[]
  let detect:ReturnType<typeof tracker>|undefined
  let registration:ReturnType<typeof registerBackground>|undefined
  let previous:Uint8ClampedArray|null=null, dim:Pixels|undefined, cast:Pixels|undefined
  let repeatStart=0,repeatedMs=0,repeatAt=0,largestGapMs=0
  let conflicts=0,unobserved=0,firstConflict=-1,firstGap=-1,longestConflict=0,run=0
  let decisionRepeat=-1
  for(let i=0;i<samples.length;i++){
    checkAbort(opts.signal)
    const original=samples[i],{t}=original
    if(!Number.isInteger(t)||t<0||(i&&t<=samples[i-1].t))throw Error('Evidence timestamps must strictly increase.')
    const image=await read(i)
    checkAbort(opts.signal)
    const {width,height,data}=image
    if(width*height>1280*720||!width||!height||data.length!==4*width*height)throw Error('Unsupported frame dimensions.')
    if(!detect){
      detect=tracker(width,height)
      registration=registerBackground(image)
      dim={width,height,data:new Uint8ClampedArray(data.length)}
      cast={width,height,data:new Uint8ClampedArray(data.length)}
    }
    const sample=detect(image,t)
    const delta=t-(samples[i-1]?.t??0)
    largestGapMs=Math.max(delta,largestGapMs)
    const gap=delta>policy.gap
    if(gap&&firstGap<0)firstGap=i
    const duplicate=samePixels(data,previous)
    if(!duplicate)repeatStart=t
    const elapsed=t-repeatStart
    if(elapsed>repeatedMs){repeatedMs=elapsed;repeatAt=repeatStart}
    if(t<=reference.at&&t>=reference.at-150&&elapsed>=policy.dwell)decisionRepeat=repeatStart
    previous??=new Uint8ClampedArray(data.length)
    previous.set(data)
    const background=i===0?null:duplicate&&i>1?frames[i-1].background:registration!.measure(image)
    const frame:AuditFrame={background,sample,match:{red:'aligned',green:'aligned'},drift:{red:null,green:null},support:{red:null,green:null},gap,duplicate}
    for(const k of blocks){
      const box=original[k]
      const support=box?colorSupport(image,k,box):null
      const {drift,match}=compareBox(box,sample[k],support)
      frame.match[k]=match;frame.drift[k]=drift;frame.support[k]=support
      if(drift!==null)drifts.push(drift)
    }
    if(blocks.some(k=>frame.match[k]==='conflict')){
      conflicts++;run++;longestConflict=Math.max(longestConflict,run)
      if(firstConflict<0)firstConflict=i
    }else run=0
    if(!sample.red||!sample.green)unobserved++
    frames.push(frame)
    const lo=dim!.data,hi=cast!.data
    for(let p=0;p<data.length;p+=4){
      lo[p]=data[p]*.8;lo[p+1]=data[p+1]*.8;lo[p+2]=data[p+2]*.8
      hi[p]=data[p]*1.07;hi[p+1]=data[p+1];hi[p+2]=data[p+2]*.91
      lo[p+3]=hi[p+3]=255
    }
    under.push(detect(dim!,t));warm.push(detect(cast!,t))
    if(opts.progress&&((i+1)%5===0||i===samples.length-1)){
      opts.progress((i+1)/samples.length)
      await new Promise<void>(resolve=>setTimeout(resolve,0))
    }
  }
  checkAbort(opts.signal)
  const trace=frames.map(f=>f.sample)
  const replay=evaluate(trace,command.task,true)
  const profiles=stressProfiles(trace,under,warm,command.task)
  const stable=profiles.filter(p=>p.result.status===replay.status).length
  const abstained=profiles.filter(p=>p.result.status==='review').length
  const findings:AuditReport['findings']=[]
  function flag(severity:AuditLevel,at:number,reason:string){findings.push({severity,at,reason})}
  const recorded=continuity(samples,command.task,reference),decoded=continuity(trace,command.task,replay)
  if(recorded)flag(recorded.severity,recorded.at,recorded.reason)
  if(decoded&&(!recorded||decoded.kind!==recorded.kind||decoded.severity!==recorded.severity||decoded.at!==recorded.at))
    flag(decoded.severity,decoded.at,'Pixel replay · '+decoded.reason)
  const alignment=summarizeRegistration(registration!.landmarks,frames)
  if(alignment.state==='shift'){
    flag('discrepancy',alignment.onset!,'Background shifted by at least '+shiftThresholdPx+' px for '+alignment.durationMs+' ms at its longest. Secure the camera and mat, recalibrate and repeat.')
  }else if(alignment.state==='transient'){
    flag('inspect',alignment.onset!,'A short background shift reached '+alignment.peakPx+' px. Check the camera mount and mat alignment.')
  }else if(alignment.state==='unknown'&&(take.origin==='camera'||take.origin==='video')){
    flag('inspect',frames.find(f=>f.background&&!f.background.offset)?.sample.t??trace[0].t,'Too few reliable background matches. Inspect the mat and camera position manually.')
  }
  if(replay.status!==reference.status)
    flag('discrepancy',Math.min(reference.at,replay.at),'Decoded frames change the recorded decision. Hold this take and inspect the source.')
  else if(Math.abs(replay.at-reference.at)>200)
    flag('inspect',Math.min(reference.at,replay.at),'Decision timing shifted by more than 200 ms. Check the visibility around onset.')
  if(firstConflict>=0){
    const substantial=longestConflict>=2||conflicts/samples.length>.1||drifts.some(x=>x>.6)
    flag(substantial?'discrepancy':'inspect',samples[firstConflict].t,
      conflicts+' frame'+(conflicts===1?' differs':'s differ')+' from the recorded boxes. Check identity, compression and framing.')
  }
  if(firstGap>=0)flag('inspect',samples[firstGap].t,'A frame gap exceeded '+policy.gap+' ms. Check the capture device or repeat.')
  if(take.origin!=='fixture'&&(decisionRepeat>=0||repeatedMs>=1000))
    flag('inspect',decisionRepeat>=0?decisionRepeat:repeatAt,'Identical pixels persist across the capture clock. Check for a frozen stream or a static shot.')
  if(unobserved)flag('inspect',trace.find(s=>!s.red||!s.green)!.t,'A block could not be measured in '+unobserved+' frame'+(unobserved===1?'':'s')+'. Verify visibility before using the trace.')
  if(stable<profiles.length){
    const unstable=profiles.find(p=>p.result.status!==replay.status)!
    flag('inspect',unstable.result.at,'A sampling or lighting probe changed the result. Inspect decision timing and record extra still frames.')
  }
  if(replay.status==='review')flag('inspect',replay.onset,'The pixel replay abstained. '+replay.reason)
  findings.sort((a,b)=>Number(b.severity==='discrepancy')-Number(a.severity==='discrepancy')||a.at-b.at)
  drifts.sort((a,b)=>a-b)
  const level=findings[0]?.severity??'consistent'
  const when=findings[0]?.at??reference.at
  const focus=Math.max(0,frames.findLastIndex(f=>f.sample.t<=when))
  return {version:'visual-audit-1',continuity:{recorded,decoded},registration:alignment,id:take.id,source:take.origin,level,reference,replay,profiles,frames,findings,conflicts,unobserved,repeatedMs,largestGapMs,stable,abstained,focus,
    drift95:drifts.length?drifts[Math.ceil(drifts.length*.95)-1]:null}
}

// Inspect the SOF dimensions before decoding untrusted archive content. The
// station produces conventional JPEG, without multi-image or dynamic sizing.
export function jpegSize(url:string){
  const prefix='data:image/jpeg;base64,'
  if(!url.startsWith(prefix)||url.length>400000)throw Error('Invalid JPEG evidence.')
  const bytes=atob(url.slice(prefix.length))
  const get=(i:number)=>bytes.charCodeAt(i)
  const word=(i:number)=>get(i)*256+get(i+1)
  if(word(0)!==0xffd8)throw Error('Missing JPEG image header.')
  let i=2
  while(i<bytes.length-3){
    if(get(i++)!==0xff)break
    while(i<bytes.length&&get(i)===0xff)i++
    const tag=get(i++), size=word(i)
    if(!Number.isFinite(size)||size<2||i+size>bytes.length||tag===0xda||tag===0xd9)break
    if(tag===0xc0||tag===0xc1||tag===0xc2){
      if(size<8)break
      const height=word(i+3),width=word(i+5)
      if(width!==640||height!==360)throw Error('Expected 640 × 360 JPEG evidence.')
      return {width,height}
    }
    i+=size
  }
  throw Error('Unreadable JPEG dimensions.')
}

export async function renderAuditFrame(ctx:CanvasRenderingContext2D,take:AuditInput,index:number){
  const {canvas}=ctx
  if(take.origin==='fixture'){
    if(!take.scene)throw Error('Missing replay scene.')
    if(canvas.width!==320||canvas.height!==180){canvas.width=320;canvas.height=180}
    draw(ctx,take.scene,take.samples[index].t,take.command.task)
    return
  }
  const url=take.frames?.[index]
  if(!url)throw Error('Missing frame '+index+'.')
  const {width,height}=jpegSize(url)
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
  const img=new Image()
  img.src=url
  await img.decode()
  if(img.naturalWidth!==width||img.naturalHeight!==height)throw Error('Unexpected frame dimensions.')
  ctx.drawImage(img,0,0)
}

export async function auditTake(take:AuditInput,opts:Options={}){
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  if(!ctx)throw Error('This browser cannot read frame pixels.')
  return auditPixels(take,async i=>{
    await renderAuditFrame(ctx,take,i)
    return ctx.getImageData(0,0,canvas.width,canvas.height)
  },opts)
}
