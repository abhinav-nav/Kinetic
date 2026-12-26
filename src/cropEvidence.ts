import {wristCrop} from './recordingLayout.ts'
import type {Field} from './field.ts'
import type {EvidenceFrame} from './miningInput.ts'
import {digest} from './fileDigest.ts'

export type Crop={at:EvidenceFrame,jpeg:string}
export function waitForVideo(video:HTMLVideoElement,signal:AbortSignal,frame:number,fps:number){
 return new Promise<void>((resolve,reject)=>{
  const timeout=setTimeout(()=>fail(),12000)
  let request:number|undefined
  function done(error?:Error){
   clearTimeout(timeout)
   signal.removeEventListener('abort',abort)
   if(request!==undefined)video.cancelVideoFrameCallback(request)
   video.onerror=null;video.onloadedmetadata=null;video.onseeked=null
   if(error)reject(error);else resolve()
  }
  const fail=()=>done(Error('Cannot verify this camera frame. Check the video duration, codec and frame rate.'))
  const abort=()=>done(new DOMException('Cancelled','AbortError'))
  if(signal.aborted){abort();return}
  signal.addEventListener('abort',abort)
  video.onerror=fail
  video.onloadedmetadata=()=>{
   if(!Number.isFinite(video.duration)||video.duration<=frame/fps||video.videoWidth<32||video.videoHeight<32)return fail()
   if(typeof video.requestVideoFrameCallback!=='function'){
    done(Error('This browser cannot verify decoded frames. Use a current browser or the desktop labeler.'))
    return
   }
   const check:VideoFrameRequestCallback=(_,meta)=>{
    if(Math.abs(meta.mediaTime*fps-frame)<.15){done();return}
    request=video.requestVideoFrameCallback(check)
   }
   request=video.requestVideoFrameCallback(check)
   video.currentTime=(frame+.1)/fps
  }
 })
}

// Crops are drawn only from a verified local file, at presentation time. The
// selected image is the same JPEG that a station job can submit after consent.
export async function cropEvidence(field:Field,at:EvidenceFrame,signal:AbortSignal):Promise<Crop>{
 const file=field.files?.get(at.file)
 if(!file||await digest(await file.arrayBuffer())!==at.sha256)throw Error('The camera file changed. Please reopen the folder.')
 signal.throwIfAborted()
 const video=document.createElement('video')
 video.muted=true;video.playsInline=true;video.preload='auto'
 const url=URL.createObjectURL(file)
 try{
  const loaded=waitForVideo(video,signal,at.frame,field.pack.fps)
  video.src=url
  await loaded
  const w=video.videoWidth,h=video.videoHeight
  const wide=at.role!=='wrist'
  const [sx,sy,sw,sh]=wide?[62,96,420,192]:[wristCrop.x*w,wristCrop.y*h,wristCrop.width*w,wristCrop.height*h]
  if(wide&&(w<482||h<288))throw Error('The calibrated tabletop region is outside this recording.')
  const canvas=document.createElement('canvas')
  canvas.width=wide?504:384
  canvas.height=2*Math.round(canvas.width*sh/sw/2)
  if(canvas.height<80||canvas.height>640)throw Error('Unexpected camera aspect ratio.')
  const ctx=canvas.getContext('2d')
  if(!ctx)throw Error('Camera preview is unavailable in this browser.')
  ctx.drawImage(video,sx,sy,sw,sh,0,0,canvas.width,canvas.height)
  const jpeg=canvas.toDataURL('image/jpeg',.94)
  if(!jpeg.startsWith('data:image/jpeg;base64,')||jpeg.length>250000)throw Error('The selected image cannot be prepared for this model.')
  return {at,jpeg}
 }finally{
  video.pause();video.removeAttribute('src');video.load()
  URL.revokeObjectURL(url)
 }
}
