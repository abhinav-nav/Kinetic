import {z} from 'zod'
import {mentioned,type Command,type Word} from './domain.ts'

export const rate=16000,packetSize=1600,maxSamples=11*rate
const samples=z.number().int().min(0).max(maxSamples)
const db=z.number().int().min(-96).max(0)
export const voiceTraceSchema=z.strictObject({
 version:z.literal('pcm-1'),sampleRate:z.literal(16000),samples:samples.min(1),
 levels:z.array(db).min(1).max(maxSamples/packetSize),peakDb:db,
 activeSamples:samples,railSamples:samples,
 finalMs:z.number().int().nonnegative().max(30000)
}).superRefine((v,ctx)=>{
 if(v.levels.length!==Math.ceil(v.samples/packetSize)||v.activeSamples>v.samples||
    v.railSamples>v.samples||v.levels.some(level=>level>v.peakDb))
  ctx.addIssue({code:'custom',message:'Inconsistent speech measurements'})
})
export type VoiceTrace=z.infer<typeof voiceTraceSchema>
export type LiveLevel={samples:number,level:number,peak:number}
const decibels=(amplitude:number)=>Math.max(-96,Math.round(20*Math.log10(amplitude/32768)))||0
export function meter(){
 const levels:number[]=[]
 let samples=0,peak=0,activeSamples=0,railSamples=0
 function add(packet:Int16Array):LiveLevel{
  if(!packet.length||packet.length>packetSize||samples%packetSize||samples+packet.length>maxSamples)
   throw Error('Invalid audio packet sequence')
  let energy=0
  // Count energy in 20 ms windows. This is signal activity, not a speech detector.
  for(let i=0;i<packet.length;i+=320){
   const n=Math.min(320,packet.length-i)
   let sum=0
   for(let j=i;j<i+n;j++){
    const a=Math.abs(packet[j])
    sum+=a*a;peak=Math.max(a,peak)
    if(a>=32760)railSamples++
   }
   if(sum/n>=32768**2*10**(-48/10))activeSamples+=n
   energy+=sum
  }
  samples+=packet.length
  const level=decibels(Math.sqrt(energy/packet.length))
  levels.push(level)
  return {samples,level,peak:decibels(peak)}
 }
 function finish(worklet:number,relay:number,packets:number,finalMs:number):VoiceTrace{
  if(worklet!==samples||relay!==samples||packets!==levels.length)throw Error('Audio counts disagree')
  return voiceTraceSchema.parse({version:'pcm-1',sampleRate:rate,samples,levels,peakDb:decibels(peak),activeSamples,railSamples,finalMs})
 }
 return {add,finish,get samples(){return samples},get peak(){return decibels(peak)}}
}

export function quality(trace:VoiceTrace){
 if(trace.railSamples/trace.samples>=.005)return 'Clipping detected. Check the transcript or speak farther from the mic.'
 if(trace.peakDb< -32||trace.activeSamples<rate*.18)return 'Low signal. Check the transcript or speak closer to the mic.'
 return null
}

// Keep provider times only when a complete pair is in bounds and ordered.
// An unavailable time stays null. Never assign a time by interpolation.
export function timedWords(words:Word[],samples:number):Word[]{
 let previous=0
 return words.map(({text,start,end})=>{
  if(start===null||end===null||!Number.isFinite(start)||!Number.isFinite(end)||
    start<previous||start<0||end<=start||end>samples/rate)
   return {text,start:null,end:null}
  previous=end
  return {text,start,end}
 })
}
const normalize=(s:string)=>s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim()
export function alignedWords(cmd:Command){
 if(!cmd.words?.length||normalize(cmd.text)!==normalize(cmd.words.map(w=>w.text).join(' ')))return []
 return cmd.words
}
export function spokenSlots(cmd:Command){
 if(!cmd.task)return []
 const words=alignedWords(cmd)
 return [cmd.task.object,cmd.task.bin].flatMap(color=>{
  const matches=words.map((word,i)=>({word,i,slots:mentioned(word.text)})).filter(m=>m.slots.includes(color))
  if(matches.length!==1||matches[0].slots.length!==1)return []
  const {word:{start,end},i}=matches[0]
  return start===null||end===null||end<=start?[]:[{color,start,end,i}]
 })
}
