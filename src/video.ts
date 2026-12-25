import {rectify,type Calibration} from './calibration.ts'
import {tracker,policy,type Sample} from './engine.ts'
import {ClipIssue,type FileEvidence} from './batch.ts'

export function getFrame(v:HTMLVideoElement,ctx:CanvasRenderingContext2D,cal?:Calibration|null){
 const sw=Math.min(v.videoWidth,v.videoHeight*16/9),sh=sw*9/16
 ctx.drawImage(v,(v.videoWidth-sw)/2,(v.videoHeight-sh)/2,sw,sh,0,0,640,360)
 const raw=ctx.getImageData(0,0,640,360)
 if(!cal)return raw
 const corrected=rectify(raw,cal)
 ctx.putImageData(corrected,0,0)
 return corrected
}

// Uploaded clips use the decoded frame's presentation timestamp. Playback
// currentTime can advance between images and is never used as a frame clock.
export function readVideo(v:HTMLVideoElement,file:File,signal:AbortSignal,progress:(fraction:number)=>void){
 return new Promise<FileEvidence>((resolve,reject)=>{
  signal.throwIfAborted()
  if(typeof v.requestVideoFrameCallback!=='function'||document.hidden)
   throw new ClipIssue('Use a visible browser tab with video frame callbacks.')
  const canvas=document.createElement('canvas')
  canvas.width=640;canvas.height=360
  const context=canvas.getContext('2d',{willReadFrequently:true})
  if(!context)throw new ClipIssue('Frame reader unavailable.')
  const ctx=context
  const detect=tracker(640,360),samples:Sample[]=[],frames:string[]=[]
  const url=URL.createObjectURL(file),startUTC=new Date().toISOString()
  let callback=0,finished=false,previous=-100,last=-1,width=0,height=0,durationMs=0,bytes=0
  const timer=window.setTimeout(()=>fail('Playback timed out. Retry this video.'),25000)
  function release(){
   finished=true
   clearTimeout(timer)
   signal.removeEventListener('abort',cancel)
   v.cancelVideoFrameCallback(callback)
   v.onloadedmetadata=null;v.onended=null;v.onerror=null
   v.pause();v.removeAttribute('src');v.load()
   URL.revokeObjectURL(url)
  }
  function fail(reason:string){
   if(finished)return
   release();reject(new ClipIssue(reason))
  }
  function cancel(){fail('Playback cancelled.')}
  function tick(_:number,meta:VideoFrameCallbackMetadata){
   if(finished)return
   try{
    const t=Math.round(meta.mediaTime*1000)
    if(!Number.isFinite(t)||t<0||t<last)return fail('Invalid media timestamps.')
    if(v.videoWidth!==width||v.videoHeight!==height)return fail('Video resolution changed.')
    last=t
    if(t-previous>=75){
     const pixels=getFrame(v,ctx)
     const jpeg=canvas.toDataURL('image/jpeg',.68)
     bytes+=jpeg.length
     if(bytes>24*1024*1024)return fail('Too much frame data. Trim the clip.')
     samples.push(detect(pixels,t));frames.push(jpeg);previous=t
     progress(Math.min(1,t/durationMs))
    }
    callback=v.requestVideoFrameCallback(tick)
   }catch{fail('Could not read a decoded frame.')}
  }
  signal.addEventListener('abort',cancel,{once:true})
  v.onloadedmetadata=()=>{
   if(finished)return
   durationMs=Math.round(1000*v.duration);width=v.videoWidth;height=v.videoHeight
   if(!Number.isFinite(durationMs)||durationMs<1||durationMs>policy.timeout)
    return fail('Use a video up to 12 seconds with a known duration.')
   if(!width||!height||width>4096||height>2160)return fail('Use a video up to 4096 × 2160.')
   callback=v.requestVideoFrameCallback(tick)
   void v.play().catch(()=>fail('Browser blocked video playback.'))
  }
  v.onerror=()=>fail('Unreadable video. Try MP4 or WebM.')
  v.onended=()=>{
   if(finished)return
   release()
   resolve({clock:{startUTC,width,height,sourceTime:0},durationMs,samples,frames})
  }
  v.muted=true;v.playsInline=true;v.preload='auto';v.src=url
 })
}
