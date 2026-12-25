import {createCanvas} from '@napi-rs/canvas'
import {draw} from '../src/scene.ts'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync} from 'node:fs'
import {makeSequence} from './registration-scenes.ts'
mkdirSync('src/clips',{recursive:true})
for(const scene of ['detour','clean','bump'] as const){
 if(process.argv.includes('--bump-only')&&scene!=='bump')continue
 const sequence=scene==='bump'?await makeSequence('Horizontal translation'):null
 const c=createCanvas(640,360),ctx=c.getContext('2d')
 const proc=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgba','-video_size','640x360','-framerate','24','-i','pipe:0','-vf','noise=alls=6:allf=t+u','-c:v','libx264','-threads','2','-crf','24','-pix_fmt','yuv420p','-movflags','+faststart','src/clips/'+scene+'.mp4'],{stdio:['pipe','ignore','inherit']})
 for(let i=0;i<(sequence?84:144);i++){
  if(scene!=='bump')draw(ctx as unknown as CanvasRenderingContext2D,scene,i/24*1000,{object:'red',bin:'blue'})
  const frame=sequence?await sequence.read(Math.min(18,Math.floor(i/4))):ctx.getImageData(0,0,640,360)
  if(!proc.stdin.write(frame.data))await once(proc.stdin,'drain')
 }
 proc.stdin.end()
 const [code]=await once(proc,'close')
 if(code!==0)throw Error('Video encode failed')
}
