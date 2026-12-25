class KineticPCM extends AudioWorkletProcessor {
 constructor(){
  super()
  this.buffer=new Int16Array(1600)
  this.i=0
  this.sent=0
  this.done=false
  this.port.onmessage=({data})=>{
   if(data!=='flush'||this.done)return
   this.done=true
   this.emit()
   // MessagePort is ordered. The main thread must wait for this marker
   // before closing the context or forwarding the speech_end event.
   this.port.postMessage({type:'flushed',samples:this.sent})
  }
 }
 emit(){
  if(!this.i)return
  const packet=this.i===1600?this.buffer:this.buffer.slice(0,this.i)
  this.sent+=this.i
  this.port.postMessage(packet.buffer,[packet.buffer])
  this.buffer=new Int16Array(1600)
  this.i=0
 }
 process(input){
  if(this.done)return false
  const samples=input[0]?.[0]
  if(samples)for(const v of samples){
   this.buffer[this.i++]=Math.max(-32768,Math.min(32767,Math.round(v*32767)))
   if(this.i===1600)this.emit()
  }
  return true
 }
}
registerProcessor('kinetic-pcm',KineticPCM)
