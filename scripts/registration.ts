import {writeFileSync} from 'node:fs'
import {profiles,makeSequence,type Condition} from './registration-scenes.ts'
import {registerBackground,summarizeRegistration,type Registration} from '../src/registration.ts'
const rows=[]
for(const condition of Object.keys(profiles) as Condition[]){
 for(const object of ['red','green'] as const)for(const bin of ['blue','gold'] as const){
  const {input,read}=await makeSequence(condition,{object,bin})
  const reg=registerBackground(await read(0))
  const trace:{sample:{t:number},background:Registration|null}[]=[]
  for(const [i,sample] of input.samples.entries())trace.push({sample,background:i?reg.measure(await read(i)):null})
  const r=summarizeRegistration(reg.landmarks,trace)
  rows.push({condition,object,bin,expected:profiles[condition],motion:input.result.status,...r})
 }
 const group=rows.slice(-4)
 console.log(condition,group.map(r=>r.state+'/'+r.measured+'/'+r.peakPx+'/'+r.motion).join(', '))
}
const sustained=rows.filter(x=>x.expected==='shift')
const steady=rows.filter(x=>x.expected==='stable')
const stats={
 total:rows.length,matched:rows.filter(x=>x.expected===x.state).length,
 sustained:sustained.length,flagged:sustained.filter(x=>x.state==='shift').length,
 motionReady:sustained.filter(x=>x.motion==='ready').length,
 stable:steady.length,falseHolds:steady.filter(x=>x.state==='shift').length
}
console.log(stats)
writeFileSync('public/registration.json',JSON.stringify({stats,rows},null,1)+'\n')
