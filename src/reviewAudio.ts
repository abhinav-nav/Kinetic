// Keep one canonical 16 kHz mono format across the microphone, Dictate and Samvaad.
export const maxSeconds=15
export function asWave(pcm:Uint8Array){
 const bytes=new Uint8Array(44+pcm.length)
 const header=new DataView(bytes.buffer)
 const label=(at:number,s:string)=>bytes.set(new TextEncoder().encode(s),at)
 label(0,'RIFF');header.setUint32(4,36+pcm.length,true);label(8,'WAVEfmt ')
 header.setUint32(16,16,true);header.setUint16(20,1,true);header.setUint16(22,1,true)
 header.setUint32(24,16000,true);header.setUint32(28,32000,true)
 header.setUint16(32,2,true);header.setUint16(34,16,true);label(36,'data')
 header.setUint32(40,pcm.length,true);bytes.set(pcm,44)
 return bytes
}

export async function voiceNote(file:Blob){
 if(!file.size||file.size>4_000_000)throw Error('Choose a short audio clip under 4 MB.')
 const audio=new OfflineAudioContext(1,16000,16000)
 const decoded=await audio.decodeAudioData(await file.arrayBuffer())
 if(decoded.duration<1||decoded.duration>maxSeconds+.1)throw Error('Choose 1–15 seconds of speech.')
 const samples=decoded.getChannelData(0)
 const pcm=new Int16Array(Math.min(samples.length,maxSeconds*16000))
 for(let i=0;i<pcm.length;i++)pcm[i]=Math.max(-32768,Math.min(32767,Math.round(samples[i]*32767)))
 return new File([asWave(new Uint8Array(pcm.buffer))],'observation.wav',{type:'audio/wav'})
}
