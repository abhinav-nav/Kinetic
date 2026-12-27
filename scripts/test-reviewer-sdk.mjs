// Exercise the production Voice Agents SDK bundle offline. Only the remote peer is simulated.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {WebSocketServer} from 'ws'
import operator from '../.runtime/kinetic-vercel/api/operator.mjs'

// The process must terminate naturally after both sessions. Never mask leaked timers.
setTimeout(()=>{throw new Error('Voice session timed out or left a live handle')},28000).unref()
const peer=new WebSocketServer({host:'127.0.0.1',port:0})
await once(peer,'listening')
const original=globalThis.fetch
const inputs=[],sessions=[]
const wav=readFileSync('operator/samples/note20.wav')
const localKey='test-local-reviewer'
const replyAudio=Buffer.alloc(640,9)
globalThis.fetch=async (url,init)=>{
 const endpoint=new URL(url)
 assert.equal(endpoint.origin,'https://apps.sarvam.ai')
 assert.equal(endpoint.searchParams.get('version'),'1')
 assert.equal(init.headers['X-API-Key'],localKey)
 sessions.push(endpoint.searchParams.get('interaction_type'))
 return Response.json({url:'ws://127.0.0.1:'+peer.address().port+'/',reference_id:'local'})
}
peer.on('connection',socket=>{
 const send=msg=>socket.send(JSON.stringify({origin:'server',timestamp:Date.now()/1000,...msg}))
 let samples=0,answered=false,greeted=false
 const connected=()=>send({type:'server.action.interaction_connected',interaction_id:'offline'})
 const endAudio=()=>send({type:'server.media.audio_chunk',status:'completed',audio_base64:'',sample_rate:16000})
 socket.on('message',raw=>{
  const msg=JSON.parse(raw.toString())
  if(msg.type==='client.action.interaction_start'){
   if(sessions.length===1)connected()
  }else if(msg.type==='client.media.text'){
   assert.match(msg.text,/Episode 20/)
   send({type:'server.media.text',text:'Check the earlier grip.'})
  }else if(msg.type==='client.media.audio_chunk'){
   assert.equal(msg.sample_rate,16000)
   const pcm=Buffer.from(msg.audio_base64,'base64')
   if(!greeted){
    // Production waits on media before signalling that the call has connected.
    assert(pcm.equals(Buffer.alloc(640)))
    connected()
    send({type:'server.media.audio_chunk',status:'pending',audio_base64:Buffer.alloc(640,3).toString('base64'),sample_rate:16000})
    endAudio()
    greeted=true
    return
   }
   inputs.push(pcm)
   samples+=pcm.length
   if(!answered&&samples>=wav.length-44){
    answered=true
    send({type:'server.event.transcription',role:'user',content:'Place the red cylinder.'})
    send({type:'server.event.transcription',role:'bot',content:'Check the earlier grip.'})
    send({type:'server.media.audio_chunk',status:'pending',audio_base64:replyAudio.toString('base64'),sample_rate:16000})
    endAudio()
    // Background audio may continue after the agent stops speaking.
    send({type:'server.media.audio_chunk',status:'pending',audio_base64:Buffer.alloc(640,2).toString('base64'),sample_rate:16000})
   }
  }
 })
})
async function turn(input){
  let status,result
  await operator({method:'POST',headers:{origin:'https://kinetic.test',host:'kinetic.test','content-type':'application/json','x-kinetic':'1',authorization:'Bearer '+localKey},
   body:{kind:'interview',org_id:'test-org',workspace_id:'test-workspace',app_id:'test-app',version:1,episode:20,input}},
   {writeHead(s){status=s},end(json){result=JSON.parse(json)}})
  return {status,result}
}
try{
 for(const input of [{mode:'chat',note:'Is there evidence of an earlier grip?'},{mode:'audio',audio:wav.toString('base64')}]){
  const {status,result}=await turn(input)
  assert.equal(status,200,result?.error)
  assert.equal(result.answer,'Check the earlier grip.')
  assert(!JSON.stringify(result).includes(localKey))
  if(input.mode==='audio'){
   assert.equal(result.question,'Place the red cylinder.')
   assert(Buffer.concat(inputs).includes(wav.subarray(44)))
   assert(Buffer.from(result.audio,'base64').subarray(44).equals(replyAudio))
  }
  console.log(input.mode,'SDK round trip passed against local peer')
 }
 assert.equal(sessions.length,2)
 assert.notEqual(sessions[0],sessions[1])
 globalThis.fetch=async()=>new Response('sensitive '+localKey,{status:401})
 const denied=await turn({mode:'chat',note:'Is there an earlier grip?'})
 assert.equal(denied.status,502)
 assert(!JSON.stringify(denied.result).includes(localKey))
 console.log('Invalid credentials rejected without echoing key')
}finally{
 globalThis.fetch=original
 for(const client of peer.clients)client.terminate()
 peer.close()
}
