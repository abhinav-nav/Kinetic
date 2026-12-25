import type {Word} from './domain.ts'
export async function post<T>(path:string,body:object):Promise<T>{
 const res=await fetch('/api/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(28000)})
 const j=await res.json()
 if(!res.ok)throw Error(j.error||'Request failed')
 return j
}
export function microphone(update:(state:string,partial?:string)=>void,finish:(text:string,words:Word[])=>void){
 let ctx:AudioContext|undefined,stream:MediaStream|undefined,ws:WebSocket|undefined
 let closed=false,started=false,ending=false
 let timer:number|undefined
 const release=()=>{clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());if(ctx&&ctx.state!=='closed')void ctx.close()}
 function cancel(){closed=true;release();ws?.close()}
 function stop(){
  if(!started||closed||ending)return
  ending=true;release()
  if(ws?.readyState===WebSocket.OPEN)ws.send('end')
  update('Transcribing')
 }
 function fail(){if(closed)return;cancel();update('Voice failed. Check the mic and Sarvam connection.')}
 ;(async()=>{
  update('Connecting')
  ctx=new AudioContext({sampleRate:16000})
  await ctx.resume()
  await ctx.audioWorklet.addModule('/mic.js')
  if(closed)return
  stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true}})
  if(closed){release();return}
  const audio=ctx.createMediaStreamSource(stream),pcm=new AudioWorkletNode(ctx,'kinetic-pcm')
  ws=new WebSocket('ws://'+location.host+'/api/speech')
  ws.onerror=ws.onclose=fail
  pcm.port.onmessage=e=>{if(!ending&&ws?.readyState===WebSocket.OPEN)ws.send(e.data)}
  ws.onmessage=e=>{
   if(closed)return
   const m=JSON.parse(e.data)
   if(m.type==='ready'){
    started=true;audio.connect(pcm);pcm.connect(ctx!.destination);timer=window.setTimeout(stop,11000);update('Listening')
   }else if(m.type==='partial')update('Listening',m.text)
   else if(m.type==='final'){cancel();finish(m.text,m.words)}
   else fail()
  }
 })().catch(fail)
 return {stop,cancel}
}

