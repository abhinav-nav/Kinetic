import WebSocket from 'ws'
import {z} from 'zod'
import {maxSamples,timedWords} from '../src/voiceTrace.ts'
import type {Word} from '../src/domain.ts'

type SpeechEvent={type:'ready'|'error'}|{type:'partial',text:string}|
 {type:'final',text:string,words:Word[],samples:number,packets:number}
const words=z.array(z.object({text:z.string().min(1).max(128),
 start:z.number().nullish().transform(v=>v??null),end:z.number().nullish().transform(v=>v??null)})).max(150)

// One manual-endpointing session. The acknowledgement counts audio forwarded
// by this gateway. It does not imply a server-side acoustic quality score.
export function relay(socket:WebSocket,send:(event:SpeechEvent)=>void){
 let phase:'connecting'|'listening'|'ending'|'closed'='connecting'
 let samples=0,packets=0
 const timer=setTimeout(fail,25000)
 function close(){
  if(phase==='closed')return
  phase='closed'
  clearTimeout(timer)
  if(socket.readyState===WebSocket.OPEN){socket.send(JSON.stringify({event:'end'}));socket.close()}
  else if(socket.readyState===WebSocket.CONNECTING)socket.terminate()
 }
 function fail(){if(phase!=='closed'){close();send({type:'error'})}}
 socket.on('error',fail).on('close',fail)
 socket.on('message',input=>{
  if(phase==='closed')return
  try{
   const m=JSON.parse(input.toString())
   if(m.event==='session.begin'){
    if(phase!=='connecting')return fail()
    phase='listening'
    socket.send(JSON.stringify({event:'speech_start'}))
    send({type:'ready'})
   }else if(m.event==='transcript.partial'&&phase==='listening'){
    send({type:'partial',text:z.string().max(1024).parse(m.text)})
   }else if(m.event==='transcript.final'){
    if(phase!=='ending')return fail()
    const text=z.string().trim().min(1).max(240).parse(m.text)
    const timed=timedWords(words.parse(m.words??[]),samples)
    close()
    send({type:'final',text,words:timed,samples,packets})
   }else if(m.event==='error')fail()
  }catch{fail()}
 })
 return {close,push(chunk:Buffer){
  if(phase!=='listening'||!chunk.length||chunk.length%2||
   samples+chunk.length/2>maxSamples||socket.readyState!==WebSocket.OPEN)return fail()
  samples+=chunk.length/2;packets++
  socket.send(JSON.stringify({event:'audio_input',audio:chunk.toString('base64')}))
 },end(){
  if(phase!=='listening'||!samples||socket.readyState!==WebSocket.OPEN)return fail()
  phase='ending'
  socket.send(JSON.stringify({event:'speech_end'}))
 }}
}
