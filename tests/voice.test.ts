import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import type WebSocket from 'ws'
import {relay} from '../server/relay.ts'
import {alignedWords,maxSamples,meter,quality,spokenSlots,timedWords,voiceTraceSchema} from '../src/voiceTrace.ts'
import {microphone} from '../src/speech.ts'
import {makeTake,validate,pack,unpack} from '../src/archive.ts'
import type {Command,Word} from '../src/domain.ts'
import {homes,bins} from '../src/engine.ts'

const task={object:'red' as const,bin:'blue' as const}
const command:Command={text:'Red to blue.',source:'Sarvam',task,words:[
 {text:'Red',start:0,end:.08},{text:'to',start:.08,end:.12},{text:'blue.',start:.12,end:.21}
]}
test('meter checks boundaries, RMS, clipping, signal activity and sample accounting',()=>{
 const a=meter()
 assert.equal(a.add(new Int16Array(1600)).level,-96)
 assert.equal(a.add(new Int16Array(1600).fill(16384)).level,-6)
 a.add(new Int16Array(53).fill(-32768))
 const trace=a.finish(3253,3253,3,64)
 assert.equal(trace.activeSamples,1653)
 assert.equal(trace.railSamples,53)
 assert.equal(trace.peakDb,0)
 assert.match(quality(trace)!,/Clipping/)
 assert.throws(()=>a.add(new Int16Array(1)),/sequence/)
 assert.throws(()=>a.finish(3252,3253,3,64),/disagree/)
 assert.throws(()=>a.finish(3253,3252,3,64),/disagree/)
 assert.throws(()=>a.finish(3253,3253,2,64),/disagree/)
 assert.throws(()=>voiceTraceSchema.parse({...trace,levels:[-1]}))
 assert.throws(()=>voiceTraceSchema.parse({...trace,activeSamples:5000}))
 const b=meter()
 b.add(new Int16Array(1600).fill(60))
 assert.match(quality(b.finish(1600,1600,1,50))!,/Low signal/)
})
test('bad or absent word times never invent a spoken slot and text remains authoritative',()=>{
 const invalid:Word[]=[{text:'red',start:null,end:.1},{text:'red',start:-1,end:.2},
  {text:'red',start:0,end:.1},{text:'to',start:.08,end:.13},{text:'blue',start:.18,end:.25}]
 const clean=timedWords(invalid,3200)
 assert.deepEqual(clean.map(w=>w.start),[null,null,0,null,null])
 assert.equal(invalid[1].start,-1)
 assert.deepEqual(spokenSlots(command).map(x=>x.color),['red','blue'])
 assert.deepEqual(alignedWords({...command,text:'Green to blue.'}),[])
 assert.deepEqual(spokenSlots({...command,text:'red red to blue',words:[command.words![0],...command.words!]}).map(x=>x.color),['blue'])
 assert.deepEqual(spokenSlots({...command,text:'हरा नहीं लाल नीले',words:[
  {text:'हरा',start:0,end:.1},{text:'नहीं',start:.1,end:.2},
  {text:'लाल',start:.2,end:.35},{text:'नीले',start:.4,end:.6}
 ]}).map(x=>x.i),[2,3])
})

class Provider extends EventEmitter{
 readyState=1
 events:{event:string,audio?:string}[]=[]
 send(message:string){this.events.push(JSON.parse(message))}
 emitMessage(data:unknown){this.emit('message',Buffer.from(JSON.stringify(data)))}
 close(){this.readyState=3;this.emit('close')}
 terminate(){this.close()}
}
test('relay accepts one complete turn, sanitizes timing and ignores late messages',()=>{
 const provider=new Provider(),events:any[]=[]
 const r=relay(provider as unknown as WebSocket,e=>events.push(e))
 provider.emitMessage({event:'session.begin'})
 r.push(Buffer.alloc(3200));r.push(Buffer.alloc(42))
 provider.emitMessage({event:'transcript.partial',text:'red'})
 r.end()
 provider.emitMessage({event:'transcript.partial',text:'late'})
 provider.emitMessage({event:'transcript.final',text:command.text,words:command.words})
 provider.emitMessage({event:'transcript.final',text:'extra'})
 assert.deepEqual(events.map(x=>x.type),['ready','partial','final'])
 assert.equal(events[2].samples,1621)
 assert.equal(events[2].packets,2)
 assert.equal(events[2].words[2].end,null)
 assert.deepEqual(provider.events.map(x=>x.event),['speech_start','audio_input','audio_input','speech_end','end'])
})
test('relay rejects early transcripts, repeated starts, empty, unaligned and over-limit streams',()=>{
 for(const item of ['early','duplicate','empty','odd','oversize','before','late']){
  const provider=new Provider(),events:any[]=[]
  const r=relay(provider as unknown as WebSocket,e=>events.push(e))
  if(item!=='before')provider.emitMessage({event:'session.begin'})
  switch(item){
   case 'early':provider.emitMessage({event:'transcript.final',text:'red'});break
   case 'duplicate':provider.emitMessage({event:'session.begin'});break
   case 'empty':r.end();break
   case 'odd':r.push(Buffer.alloc(3));break
   case 'oversize':r.push(Buffer.alloc(maxSamples*2+2));break
   case 'before':r.push(Buffer.alloc(6));break
   case 'late':r.push(Buffer.alloc(8));r.end();r.push(Buffer.alloc(8));break
  }
  assert.equal(events.at(-1).type,'error',item)
  assert.equal(provider.readyState,3)
 }
})

// Run the actual AudioWorklet processor and browser speech controller against
// an in-process gateway and scripted provider. No audio hardware or network.
type Processor={port:{postMessage:(data:unknown,transfer?:ArrayBuffer[])=>void,onmessage:(e:{data:unknown})=>void},process:(v:Float32Array[][])=>boolean}
let ProcessorClass:new()=>Processor
Object.assign(globalThis,{
 AudioWorkletProcessor:class{port={}},
 registerProcessor:(_:string,worklet:new()=>Processor)=>{ProcessorClass=worklet},
 window:globalThis,location:{host:'station.invalid'}
})
await import(new URL('../public/mic.js',import.meta.url).href)
test('all 1,600 possible end positions drain exactly once, with no padding or late packets',()=>{
 const data=Float32Array.from({length:3200},(_,i)=>(i%19-9)/10)
 for(let tail=0;tail<1600;tail++){
  const worklet=new ProcessorClass(),sizes:number[]=[],markers:number[]=[]
  worklet.port.postMessage=raw=>{
   if(raw instanceof ArrayBuffer)sizes.push(raw.byteLength/2)
   else markers.push((raw as {samples:number}).samples)
  }
  const n=1600+tail
  for(let i=0;i<n;i+=128)worklet.process([[data.subarray(i,Math.min(n,i+128))]])
  worklet.port.onmessage({data:'flush'})
  worklet.port.onmessage({data:'flush'})
  assert.equal(worklet.process([[data]]),false)
  assert.deepEqual(sizes,tail?[1600,tail]:[1600])
  assert.deepEqual(markers,[n])
 }
})
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve))
function harness(options:{badCount?:boolean,waitPermission?:boolean,missingMarker?:boolean}={}){
 const provider=new Provider()
 let processor:Processor,stops=0,contextsClosed=0,connections=0,grant=()=>{}
 class Context{
  sampleRate=16000
  state='running'
  resume=async()=>{}
  audioWorklet={addModule:async()=>{}}
  createMediaStreamSource(){return {connect(){}}}
  async close(){contextsClosed++;this.state='closed'}
 }
 class Node{
  port={onmessage:(_:unknown)=>{},postMessage:(data:unknown)=>queueMicrotask(()=>processor.port.onmessage({data}))}
  constructor(){
   processor=new ProcessorClass()
   processor.port.postMessage=(raw,transfer=[])=>{
    const data=structuredClone(raw,{transfer})
    if(options.missingMarker&&data instanceof ArrayBuffer&&data.byteLength<3200)return
    queueMicrotask(()=>this.port.onmessage({data}))
   }
  }
  connect(){}
 }
 class Socket{
  static OPEN=1
  readyState=1
  onmessage:(e:{data:string})=>void=()=>{}
  session=relay(provider as unknown as WebSocket,event=>{
   if(options.badCount&&event.type==='final')event.packets++
   queueMicrotask(()=>this.onmessage({data:JSON.stringify(event)}))
  })
  constructor(){
   connections++
   queueMicrotask(()=>provider.emitMessage({event:'session.begin'}))
  }
  send(data:ArrayBuffer|string){
   if(data==='end'){
    this.session.end()
    provider.emitMessage({event:'transcript.final',text:command.text,words:command.words})
   }else if(typeof data!=='string')this.session.push(Buffer.from(data))
  }
  close(){this.readyState=3;this.session.close()}
 }
 const track={stop(){stops++}}
 const stream={getTracks:()=>[track]}
 Object.assign(globalThis,{AudioContext:Context,AudioWorkletNode:Node,WebSocket:Socket})
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{
  getUserMedia:async()=>{
   if(options.waitPermission)await new Promise<void>(resolve=>{grant=resolve})
   return stream
  }
 }}})
 const updates:string[]=[],finals:Parameters<Parameters<typeof microphone>[1]>[]=[]
 const session=microphone(state=>updates.push(state),(...args)=>finals.push(args))
 return {session,updates,finals,provider,grant:()=>grant(),read:()=>({stops,contextsClosed,connections}),
  push:(data:Float32Array)=>processor.process([[data]])}
}
test('finish drains the last partial PCM packet byte-for-byte before end and round-trips the trace',async t=>{
 const h=harness();t.after(h.session.cancel);await tick()
 assert.deepEqual(h.updates,['Connecting','Listening'])
 const input=Float32Array.from({length:3713},(_,i)=>i%2?.25:-.25)
 for(let i=0;i<input.length;i+=128)h.push(input.subarray(i,i+128))
 h.session.stop();h.session.stop()
 await tick()
 const bytes=Buffer.concat(h.provider.events.filter(x=>x.audio).map(x=>Buffer.from(x.audio!,'base64')))
 assert.equal(bytes.byteLength,7426)
 for(let i=0;i<input.length;i++)assert.equal(bytes.readInt16LE(2*i),Math.round(input[i]*32767))
 assert.equal(h.finals.length,1)
 const [text,words,speech]=h.finals[0]
 assert.equal(speech.samples,3713);assert.equal(speech.levels.length,3)
 assert.equal(quality(speech),null)
 assert.deepEqual(words,command.words)
 assert.equal(h.read().contextsClosed,1)
 assert(h.read().stops>0)
 assert.equal(h.push(new Float32Array(1)),false)
 const samples=Array.from({length:13},(_,i)=>({t:i*100,green:homes.green,red:i<6?homes.red:{...homes.red,x:bins.blue.x,y:bins.blue.y}}))
 const take=makeTake({origin:'test',command:{...command,task,text,words,speech},samples,frames:samples.map(()=> 'data:image/jpeg;base64,AAAA')})
 assert.deepEqual(await unpack(await pack(take)),take)
 assert.throws(()=>validate({...take,command:{...take.command,source:'Local'}}),/provenance/)
 assert.throws(()=>validate({...take,command:{...take.command,words:[{text:'red',start:0,end:2}]}}),/provenance/)
})
test('dropped tail, count mismatch, null signal and cutoff never pass partial commands to parsing',async t=>{
 for(const mode of ['drop','count','silent','limit']){
  const h=harness({missingMarker:mode==='drop',badCount:mode==='count'});t.after(h.session.cancel);await tick()
  h.push(new Float32Array(mode==='limit'?maxSamples:3713).fill(mode==='silent'?0:.25))
  if(mode!=='limit')h.session.stop()
  await tick()
  assert.equal(h.finals.length,0)
  assert.match(h.updates.at(-1)!,/incomplete|verify|signal|limit/,mode)
  assert.equal(h.read().contextsClosed,1)
 }
})
test('permission resolving after cancellation closes the track without connecting a socket',async()=>{
 const h=harness({waitPermission:true});await tick()
 h.session.cancel();h.grant();await tick()
 assert.equal(h.read().connections,0)
 assert.equal(h.read().stops,1)
 assert.equal(h.read().contextsClosed,1)
 assert.equal(h.finals.length,0)
})
