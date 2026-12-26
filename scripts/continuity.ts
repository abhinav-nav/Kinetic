import {writeFileSync} from 'node:fs'
import {makeSequence,type Extension} from './registration-scenes.ts'
import {auditPixels,type AuditLevel} from '../src/forensics.ts'
import {finalFrame} from '../src/engine.ts'

const expectations:Record<Extension,AuditLevel>={
 'Settled':'consistent','Jitter':'consistent','Exit':'discrepancy',
 'Exit and return':'discrepancy','Second action':'discrepancy',
 'Brief loss':'inspect','Late occlusion':'discrepancy','Last frame exit':'discrepancy'
}
const rows=[]
for(const condition of Object.keys(expectations) as Extension[]){
 for(const object of ['red','green'] as const)for(const bin of ['blue','gold'] as const){
  const {input,read}=await makeSequence('Fixed mat',{object,bin},condition)
  const r=await auditPixels(input,read)
  const recorded=r.continuity!.recorded,decoded=r.continuity!.decoded
  rows.push({condition,object,bin,expected:expectations[condition],motion:r.reference.status,decisionMs:r.reference.at,
   finalFramePass:finalFrame(input.samples.at(-1)!,input.command.task),
   recorded:recorded?.severity??'consistent',decoded:decoded?.severity??'consistent',
   onsetMs:decoded?.at??null,confirmedMs:decoded?.through??null,reason:decoded?.kind??null,observed:r.level})
 }
}
const bad=rows.filter(row=>row.expected==='discrepancy')
const clear=rows.filter(row=>row.expected==='consistent')
const stats={total:rows.length,matched:rows.filter(row=>row.observed===row.expected).length,
 held:bad.filter(row=>row.observed==='discrepancy').length,adverse:bad.length,
 earlyReady:bad.filter(row=>row.motion==='ready').length,lastFrameMiss:bad.filter(row=>row.finalFramePass).length,
 clean:clear.length,falseHolds:clear.filter(row=>row.observed==='discrepancy').length,
 inspect:rows.filter(row=>row.expected==='inspect').length,
 independentAgreement:rows.filter(row=>row.recorded===row.decoded).length}
console.log(stats)
writeFileSync('src/continuity-bench.json',JSON.stringify({stats,rows},null,1)+'\n')
if(rows.some(r=>r.observed!==r.expected||r.recorded!==r.expected||r.decoded!==r.expected||r.motion!=='ready'))process.exitCode=1
