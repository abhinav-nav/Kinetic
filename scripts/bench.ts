import {createCanvas} from '@napi-rs/canvas'
import {evaluate,finalFrame} from '../src/engine.ts'
import {simulate,motionScenarios as scenarios} from '../src/scene.ts'
type Scene=keyof typeof scenarios
import {writeFileSync} from 'node:fs'
const expected={detour:'block',clean:'ready',wrongBin:'bin',occluded:'review',double:'review',cross:'ready'}
const conditions=[
 {name:'Nominal'}, {name:'Dim light',gain:.72,noise:12},
 {name:'Warm light',hue:10,gain:1.05,noise:8},{name:'Cool light',hue:-12,noise:6},
 {name:'Small blocks',size:.72,offset:-6,noise:12},{name:'Large blocks',size:1.14,offset:4,gain:.86},
 {name:'Low frame rate',step:166,noise:10},{name:'High noise',noise:36,gain:.86,step:125}
]
const rows=[]
const ctx=createCanvas(320,180).getContext('2d') as unknown as CanvasRenderingContext2D
for(const c of conditions)for(const scene of Object.keys(scenarios) as Scene[])for(const object of ['red','green'] as const)for(const bin of ['blue','gold'] as const){
 const task={object,bin}
 const samples=simulate(ctx,scene,task,{...c,seed:rows.length+1},c.step)
 const result=evaluate(samples,task,true)
 rows.push({profile:c.name,scene,object,bin,expected:expected[scene],observed:result.status,at:result.at,reason:result.reason,baseline:finalFrame(samples.at(-1)!,task)})
}
const correct=rows.filter(r=>r.expected===r.observed).length
const unsafe=rows.filter(r=>r.expected!=='ready')
const falseReady=unsafe.filter(r=>r.observed==='ready').length
const stats={total:rows.length,correct,unsafe:unsafe.length,falseReady,baselineFalseReady:unsafe.filter(r=>r.baseline).length}
console.log(stats)
console.log(rows.filter(r=>r.expected!==r.observed).slice(0,3))
writeFileSync('public/bench.json',JSON.stringify({stats,conditions,rows},null,1)+'\n')
if(falseReady)process.exitCode=1

