import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {createCanvas,loadImage} from '@napi-rs/canvas'
import {keys,root,picks,picture,input,windows,type Robot} from './evidence.ts'
import {hash,type Usage} from './gateway.ts'
import {validate} from '../../src/sidecar.ts'
import {returnConflict,type Label,type Score} from '../../src/semantic.ts'
import reference from './reference.json'

// Recompute from published responses on a clean checkout. Never contact the gateway.
const replay=process.argv.includes('--replay')||!existsSync(root+'/run.json')
const saved=replay?JSON.parse(readFileSync('src/mined.json','utf8')):null
const run:{datasets:Record<Robot,Label[]>,receipts:Record<string,Usage>}=saved?{datasets:saved.labels,receipts:saved.receipts}:JSON.parse(readFileSync(root+'/run.json','utf8'))
const controlsByKey={} as Record<Robot,Record<number,Score>>
const ran=Object.values(run.receipts)
const models=[...new Set(ran.map(x=>x.model))].map(model=>{
 const group=ran.filter(r=>r.model===model).sort((a,b)=>a.ms-b.ms)
 return {model,calls:group.length,input:group.reduce((a,b)=>a+b.input,0),output:group.reduce((a,b)=>a+b.output,0),
  medianMs:group[Math.floor(group.length/2)].ms,estimatedINR:+group.reduce((s,x)=>s+x.estimatedINR,0).toFixed(6)}
})
// Fixed pixel baseline. Count chromatic pixels in a central gripper region.
async function pixels(jpeg:Buffer,center:boolean){
 const image=await loadImage(jpeg)
 const {width,height}=image
 const ctx=createCanvas(width,height).getContext('2d')
 ctx.drawImage(image,0,0)
 const {data}=ctx.getImageData(0,0,width,height)
 const colors=[{count:0,x:0,y:0},{count:0,x:0,y:0}]
 for(let i=0;i<data.length;i+=4){
  const x=i/4%width,y=Math.floor(i/4/width)
  if(center&&(x<width*.34||x>width*.66||y<height*.22||y>.85*height))continue
  const r=data[i],g=data[i+1],b=data[i+2]
  const c=r>g*1.45&&r>b*1.5&&r>55?colors[0]:b>r*1.45&&b>g*1.1&&b>55?colors[1]:null
  if(c){c.count++;c.x+=x;c.y+=y}
 }
 return colors.map(c=>({...c,x:c.x/c.count,y:c.y/c.count}))
}
function count(rows:boolean[]){return rows.filter(Boolean).length}
function matrix(rows:{truth:boolean,guess:boolean}[]){
 const tp=rows.filter(x=>x.truth&&x.guess).length,tn=rows.filter(x=>!x.truth&&!x.guess).length
 return {tp,tn,fp:rows.filter(x=>!x.truth&&x.guess).length,fn:rows.filter(x=>x.truth&&!x.guess).length}
}
const sections=[]
for(const key of keys){
 const ps=picks(key),ls=run.datasets[key],d=input(key),{p}=d
 validate(d,ls)
 const controls:Record<number,Score>=saved?saved.controls[key]:JSON.parse(readFileSync(root+'/'+key+'-controls.json','utf8'))
 controlsByKey[key]=controls
 if(Object.values(controls).some(c=>run.receipts[c.id]?.model!=='sarvam-prism'))throw Error('Missing Prism receipt')
 const seen=ls.flatMap(x=>x.events)
 if(ps.length!==reference[key].length||seen.length!==ps.length||ls.length!==p.episodes.length)throw Error('Mismatched test set')
 const rows:{episode:number,wrist:number,expected:string,baseline:string,clef:string,duration:number}[]=[]
 for(const [i,ev] of ps.entries()){
  const [r,b]=await pixels(picture(ev.camera,ev.wrist),true)
  const baseline=Math.max(r.count,b.count)<30?'unclear':r.count>b.count?'red':'blue'
  const expected=reference[key][i]==='r'?'red':'blue'
  rows.push({episode:ev.id,wrist:ev.wrist,expected,baseline,clef:seen[i].color,duration:ev.open-ev.close})
 }
 const labels=ls.map(x=>{
  const truth=rows.filter(y=>y.episode===x.episode&&y.duration>=5).map(y=>y.expected)
  const sequenceMatches=truth.length>0&&truth.join(',')===x.proposed.targets.join(',')
  return {episode:x.episode,truth,sequenceMatches,flags:x.flags,prism:x.check?.choice,swapped:controls[x.episode]?.choice}
 })
 const expected=labels.filter(x=>x.truth.length)
 sections.push({key,repo:p.repo,revision:p.revision,episodes:ls.length,frames:p.frames,picks:ps.length,local:count(rows.map(r=>r.baseline===r.expected)),clef:count(rows.map(r=>r.clef===r.expected)),
  unscored:ls.length-expected.length,sequence:count(expected.map(x=>x.sequenceMatches)),
  unsupportedReturns:ls.filter(returnConflict).map(x=>x.episode),
  ready:ls.filter(x=>!x.flags.length).length,recovery:ls.filter(x=>x.proposed.kind==='recovery').map(x=>x.episode),
  repairs:ls.filter(x=>x.proposed.repair).length,
  proposed:labels.filter(x=>x.prism).length,supported:labels.filter(x=>x.prism==='supported').length,
  swapped:labels.filter(x=>x.swapped).length,contradicted:labels.filter(x=>x.swapped==='contradicted').length,
  falseSupport:labels.filter(x=>x.swapped==='supported').length,
  uniqueControls:new Set(Object.values(controls).map(c=>c.id)).size,rows,labels})
}
const pairs:{source:string,first:number,last:number,tag:string,truth:boolean,extra:boolean,local:boolean,clef:boolean,choice:string}[]=[]
const ur=input('ur5')
for(const w of windows()){
 const {scene}=run.datasets.ur5[w.last].window!
 const [a,b]=await Promise.all(w.images.map(j=>pixels(j,false)))
 const local=a.some((x,i)=>x.count>=16&&b[i].count>=16&&Math.hypot(x.x-b[i].x,x.y-b[i].y)>24)
 const source=ur.p.episodes[w.first].source!
 const tag=reference.interventions[source as keyof typeof reference.interventions]
 if(!tag)throw Error('Missing intervention tag')
 const extra=ur.p.episodes.filter(x=>x.source===source).flatMap(x=>ur.events[x.id]).filter(c=>c.open-c.close>=5).length>2
 pairs.push({source,first:w.first,last:w.last,tag,truth:tag!=='A',extra,local,clef:['red','blue','both'].includes(scene.choice),choice:scene.choice})
}
const recovery=Object.fromEntries((['extra','local','clef'] as const).map(key=>[key,matrix(pairs.map(p=>({truth:p.truth,guess:p[key]})))]))
const id=hash(JSON.stringify(run))
const benchmark={version:'kinetic.semantic.bench.v1',run:id,models,estimatedINR:+models.reduce((s,m)=>s+m.estimatedINR,0).toFixed(5),sections,recovery,pairs,
 limitations:'Exploratory checks on these sources. Color reference is visual review of selected crops with task context. No independent human adjudication or downstream policy evaluation. The 19 tagged cuts and 15 within-run controls are preselected. No continuous intervention detection claim. Color-swaps are constructed stress tests. Repeated inputs share cached responses.'}
const batch={version:'kinetic.semantic.v1',id,models,labels:run.datasets,receipts:run.receipts,controls:controlsByKey,
 sources:sections.map(s=>({key:s.key,repo:s.repo,revision:s.revision,sha256:hash(readFileSync('public/assets/field-'+s.key+'.json'))}))}
if(replay){
 if(JSON.stringify(batch)!==JSON.stringify(saved)||JSON.stringify(benchmark)!==JSON.stringify(JSON.parse(readFileSync('src/mining-bench.json','utf8'))))throw Error('Replay differs from the recorded run. Check the inputs and FFmpeg version.')
 console.log('Verified source manifests, predictions, local baselines, controls and benchmark.')
}else{
 writeFileSync('src/mined.json',JSON.stringify(batch)+'\n')
 writeFileSync('src/mining-bench.json',JSON.stringify(benchmark,null,2)+'\n')
 }
console.log(sections.map(({rows,labels,repo,revision,...s})=>s),recovery,models,benchmark.estimatedINR)
