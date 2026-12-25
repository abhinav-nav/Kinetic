class KineticPCM extends AudioWorkletProcessor {
 constructor(){super();this.buffer=new Int16Array(1600);this.i=0}
 process(input){
  const samples=input[0]?.[0]
  if(samples)for(const v of samples){
   this.buffer[this.i++]=Math.max(-32768,Math.min(32767,Math.round(v*32767)))
   if(this.i===1600){this.port.postMessage(this.buffer.buffer,[this.buffer.buffer]);this.buffer=new Int16Array(1600);this.i=0}
  }
  return true
 }
}
registerProcessor('kinetic-pcm',KineticPCM)
