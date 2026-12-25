import {meter,maxSamples,rate,timedWords,type LiveLevel,type VoiceTrace} from './voiceTrace.ts'
import type {Word} from './domain.ts'
export async function post<T>(path:string,body:object):Promise<T>{
 const res=await fetch('/api/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(28000)})
 const j=await res.json()
 if(!res.ok)throw Error(j.error||'Request failed')
 return j
}
export function microphone(
 update:(state:string,partial?:string)=>void,
 finish:(text:string,words:Word[],trace:VoiceTrace)=>void,
 level?:(state:LiveLevel)=>void
){
 let ctx:AudioContext|undefined,stream:MediaStream|undefined,ws:WebSocket|undefined,pcm:AudioWorkletNode|undefined
 let phase:'connecting'|'listening'|'flushing'|'transcribing'|'closed'='connecting'
 let timer:number|undefined,worklet=0,stoppedAt=0
 const stats=meter()
 const limit='11-second limit reached. Repeat a shorter instruction and finish speaking.'
 const release=()=>{
  stream?.getTracks().forEach(t=>t.stop())
  if(ctx&&ctx.state!=='closed')void ctx.close().catch(()=>{})
 }
 function cancel(){
  if(phase==='closed')return
  phase='closed';clearTimeout(timer);release();ws?.close()
 }
 function fail(message='Voice failed. Check the microphone and Sarvam connection.'){
  if(phase==='closed')return
  cancel();update(message)
 }
 function deadline(ms:number,message:string){
  clearTimeout(timer);timer=window.setTimeout(()=>fail(message),ms)
 }
 function stop(){
  if(phase!=='listening'||!pcm)return
  phase='flushing';stoppedAt=performance.now()
  update('Transcribing')
  deadline(1800,'The audio buffer did not finish. Please speak again.')
  pcm.port.postMessage('flush')
  stream?.getTracks().forEach(t=>t.stop())
 }
 function packet(data:unknown){
  if(phase==='closed')return
  if(!ws||ws.readyState!==WebSocket.OPEN||!['listening','flushing'].includes(phase))return fail()
  try{
   if(data instanceof ArrayBuffer){
    if(stats.samples+data.byteLength/2>=maxSamples)return fail(limit)
    const reading=stats.add(new Int16Array(data))
    ws.send(data);level?.(reading)
    return
   }
   const ack=data as {type:string,samples:number}
   if(phase!=='flushing'||ack.type!=='flushed'||ack.samples!==stats.samples)return fail('Audio was incomplete. Please speak again.')
   if(stats.samples<rate*.15||stats.peak<=-70)return fail('No clear audio signal. Check the microphone and try again.')
   worklet=ack.samples;phase='transcribing'
   release();ws.send('end')
   deadline(10000,'No final transcript received. Try again or type your instruction.')
  }catch{fail('Invalid audio stream. Please speak again.')}
 }
 function closed(){return phase==='closed'}
 ;(async()=>{
  update('Connecting')
  deadline(20000,'Microphone setup timed out. Check permission and try again.')
  ctx=new AudioContext({sampleRate:rate})
  await ctx.resume()
  if(closed())return
  if(ctx.sampleRate!==rate)return fail('This browser cannot open a 16 kHz audio context. Type the instruction instead.')
  await ctx.audioWorklet.addModule('/mic.js')
  if(closed())return
  stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true}})
  if(closed()){release();return}
  for(const track of stream.getTracks())track.onended=()=>{
   if(phase==='connecting'||phase==='listening')fail('Microphone disconnected. Check the source and try again.')
  }
  const audio=ctx.createMediaStreamSource(stream)
  pcm=new AudioWorkletNode(ctx,'kinetic-pcm')
  pcm.onprocessorerror=()=>fail('Audio processing stopped. Please retry the instruction.')
  pcm.port.onmessage=e=>packet(e.data)
  ws=new WebSocket('ws://'+location.host+'/api/speech')
  ws.onerror=ws.onclose=()=>fail()
  ws.onmessage=e=>{
   if(closed())return
   try{
    const m=JSON.parse(e.data)
    if(m.type==='ready'&&phase==='connecting'){
     phase='listening'
     audio.connect(pcm!);pcm!.connect(ctx!.destination)
     deadline(11000,limit);update('Listening')
    }else if(m.type==='partial'){
     if(phase==='listening')update('Listening',m.text)
    }else if(m.type==='final'&&phase==='transcribing'){
     const trace=stats.finish(worklet,m.samples,m.packets,Math.round(performance.now()-stoppedAt))
     const words=timedWords(m.words,trace.samples)
     if(typeof m.text!=='string'||!m.text.trim())return fail('No transcript. Please try again.')
     cancel();finish(m.text,words,trace)
    }else fail()
   }catch{fail('Could not verify the audio and transcript. Please speak again.')}
  }
 })().catch(()=>fail())
 return {stop,cancel}
}
