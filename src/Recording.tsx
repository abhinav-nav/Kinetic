import {useEffect,useRef,useState} from 'react'
import type {Field} from './field.ts'

export function Recording({field,file,row,last,playing,speed,setRow,play}:{
 field:Field,file:string,row:number,last:number,playing:boolean,speed:number,setRow:(n:number)=>void,play:(b:boolean)=>void
}){
 const video=useRef<HTMLVideoElement>(null),fps=field.pack.fps
 const [error,fail]=useState('')
 const cursor=useRef(row)
 cursor.current=row
 useEffect(()=>{
  const v=video.current!,local=field.files?.get(file)
  const url=local?URL.createObjectURL(local):'/assets/'+file
  v.src=url
  return ()=>{v.pause();v.removeAttribute('src');v.load();if(local)URL.revokeObjectURL(url)}
 },[file,field])
 useEffect(()=>{
  const v=video.current!
  v.playbackRate=speed
  if(!playing){v.pause();return}
  let handle=0,active=true
  function tick(){
   if(!active)return
   const n=Math.min(last,Math.floor(v.currentTime*fps+1e-5))
   if(n!==cursor.current)setRow(n)
   if(!v.ended)handle=requestAnimationFrame(tick)
  }
  if(cursor.current===0)v.currentTime=0
  v.play().then(tick).catch(()=>{if(active)play(false)})
  return ()=>{active=false;cancelAnimationFrame(handle);v.pause()}
 },[playing,fps,last,speed,setRow,play])
 useEffect(()=>{
  if(playing)return
  const v=video.current!
  function sync(){v.currentTime=(row+.1)/fps}
  if(v.readyState>=1)sync()
  else v.addEventListener('loadedmetadata',sync)
  return ()=>v.removeEventListener('loadedmetadata',sync)
 },[playing,row,fps])
 return <>
  <video ref={video} aria-label="Robot recording" className="dk-film" muted playsInline preload="auto"
   onEnded={()=>{play(false);setRow(last)}} onError={()=>{if(video.current?.getAttribute('src')){play(false);fail('Camera unavailable. Use Signals to review the log.')}}}/>
  {error&&<p className="dk-loading" role="alert">{error}</p>}
 </>
}
