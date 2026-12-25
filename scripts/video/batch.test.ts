import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createCanvas,ImageData,loadImage} from '@napi-rs/canvas'
import {readVideo} from '../../src/video.ts'
import {runBatch} from '../../src/batch.ts'
import {auditPixels} from '../../src/forensics.ts'
import {localCommand} from '../../src/domain.ts'
import {recognizeClip} from '../../src/preflight.ts'
import type {Take} from '../../src/archive.ts'

// Browser event harness. FFmpeg supplies actual 12 Hz decoded pixels from the
// bundled 24 Hz MP4s. Presented media timestamps advance without a wall clock.
const w=640,h=360,stride=w*h*4
Object.assign(globalThis,{
 window:globalThis,document:{hidden:false,createElement:()=>createCanvas(w,h)}
})
const bytes=(name:string)=>readFileSync(new URL('../../src/clips/'+name+'.mp4',import.meta.url))
const url=(name:string)=>'data:video/mp4;base64,'+bytes(name).toString('base64')
function decoder(raw:Buffer){
 const canvas=createCanvas(w,h),ctx=canvas.getContext('2d')
 const count=raw.length/stride
 let stopped=false,handle=0,callback:VideoFrameRequestCallback|undefined
 const v=Object.assign(canvas,{
  muted:false,playsInline:false,preload:'',duration:count/12,currentTime:0,
  videoWidth:w,videoHeight:h,src:'',
  pause:()=>{stopped=true},removeAttribute:()=>{},load:()=>{},
  requestVideoFrameCallback:(fn:VideoFrameRequestCallback)=>{callback=fn;return ++handle},
  cancelVideoFrameCallback:()=>{callback=undefined},
  play:async()=>{
   assert.equal(v.muted,true)
   for(let i=0;i<count&&!stopped;i++){
    const image=new ImageData(new Uint8ClampedArray(raw.buffer,raw.byteOffset+i*stride,stride),w,h)
    ctx.putImageData(image,0,0)
    callback?.(i*1000/12,{mediaTime:i/12} as VideoFrameCallbackMetadata)
   }
   v.onended?.(new Event('ended'))
  }
 }) as unknown as HTMLVideoElement
 queueMicrotask(()=>v.onloadedmetadata?.(new Event('loadedmetadata')))
 return v
}
test('three compressed demo clips enter review with independent motion and visual decisions',async()=>{
 const refs={clean:url('clean'),detour:url('detour'),bump:url('bump')}
 const files=['clean','bump','detour'].map((k,i)=>new File([new Uint8Array(bytes(k))],'renamed-'+i+'.mp4'))
 const saved:Take[]=[]
 const report=await runBatch(files,localCommand('red to blue'),false,new AbortController().signal,{
  example:async f=>!!await recognizeClip(f,refs),
  read:async(f,signal,progress)=>{
   const raw=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i','pipe:0','-an','-vf','select=not(mod(n\\,2))','-fps_mode','passthrough','-f','rawvideo','-pix_fmt','rgba','pipe:1'],
    {input:Buffer.from(await f.arrayBuffer()),maxBuffer:85*1024*1024})
   return readVideo(decoder(raw),f,signal,progress)
  },
  audit:async take=>{
   const ctx=createCanvas(w,h).getContext('2d')
   return auditPixels(take,async i=>{
    ctx.drawImage(await loadImage(take.frames![i]),0,0)
    return ctx.getImageData(0,0,w,h)
   })
  },
  save:async t=>{saved.push(t)}
 })
 assert.equal(report.summary.errors,0,JSON.stringify(report.rows))
 assert.equal(report.summary.uploads.saved,0)
 assert.equal(report.summary.simulations.saved,3)
 assert.equal(report.summary.simulations.hold,2)
 assert.equal(report.rows[1].audit?.registration?.state,'shift')
 assert.equal(report.rows[1].result?.status,'ready')
 assert.equal(report.rows[2].result?.status,'block')
 assert.deepEqual(saved.map(t=>t.samples.length),[72,42,72])
 assert.deepEqual(saved[0].samples.slice(0,4).map(s=>s.t),[0,83,167,250])
 assert(saved.every(t=>t.review==='pending'&&t.origin==='test'))
})
test('file reader rejects long media before playback and never starts cancelled work',async()=>{
 const f=new File(['short'],'demo.mp4'),ctrl=new AbortController()
 const v=decoder(Buffer.alloc(0))
 Object.assign(v,{duration:13})
 await assert.rejects(readVideo(v,f,ctrl.signal,()=>{}),/12 seconds/)
 ctrl.abort()
 await assert.rejects(readVideo(v,f,ctrl.signal,()=>{}),{name:'AbortError'})
})
