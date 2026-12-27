// Local numerical counterpart of scripts/semantic/forecast.py. Fit one
// ridge regression per offset. Only measured state history and the last
// observed command are available at prediction time.
import type {WindowShape} from './actionWindows.ts'

type Clip={episode:number,group:string,first:number,endExclusive:number,split:'train'|'validation'}
export type ForecastInput={
 robot:string,states:string[],actions:string[],fps:number,shape:WindowShape,
 items:Clip[],train:string[],validation:string[]
}
export const alpha=0.01
type Row={ep:number,f:number,s:Float64Array,a:Float64Array}
type Sample={r:Row,x:Float64Array,prev:Float64Array,y:Float64Array}
function indices(available:string[],wanted:string[]){
 return wanted.map(name=>{
  if(available.filter(x=>x===name).length!==1)throw Error('Missing or ambiguous channel '+name)
  return available.indexOf(name)
 })
}

function columns(m:ForecastInput){
 const arm=m.robot==='ur5'
 if(!arm&&!['so101_follower','so_follower','so101'].includes(m.robot))throw Error('No forecast profile for this robot.')
 const actions=arm?['target_x','target_y','target_z']:['shoulder_pan.pos','shoulder_lift.pos','elbow_flex.pos','wrist_flex.pos','wrist_roll.pos']
 const states=arm?['robot_x','robot_y','robot_z','q1','q2','q3','q4','q5','q6','gripper']:[...actions,'gripper.pos']
 return {actions,states}
}

// CSV task IDs are deliberately ignored. Round the actual channels to
// float32 just like buildWindows, then use float64 for the entire fit.
function rowsFor(m:ForecastInput,part:Clip['split'],layout:ReturnType<typeof columns>){
 const ac=indices(m.actions,layout.actions),sc=indices(m.states,layout.states)
 const lines=m[part],rows:Row[]=[]
 for(const c of m.items)if(c.split===part){
  if(!Number.isSafeInteger(c.first)||!Number.isSafeInteger(c.endExclusive)||c.first<0||
    c.endExclusive<=c.first||c.endExclusive-c.first>lines.length-rows.length)throw Error('Invalid forecast interval.')
  for(let f=c.first;f<c.endExclusive;f++){
   const raw=lines[rows.length].split(','),vals=raw.map(Number)
   if(vals.length!==4+m.actions.length+m.states.length||vals[0]!==c.episode||vals[1]!==f||
    Math.abs(vals[2]*m.fps-f)>.1||raw.some(v=>!v.trim())||!vals.every(v=>Number.isFinite(Math.fround(v))))
    throw Error('A forecast row does not match its recording.')
   rows.push({ep:c.episode,f,s:Float64Array.from(sc,k=>Math.fround(vals[4+m.actions.length+k])),
    a:Float64Array.from(ac,k=>Math.fround(vals[4+k]))})
  }
 }
 if(rows.length!==lines.length)throw Error('Unexpected rows outside the selected episodes.')
 return rows
}

function samples(data:Row[],history:number,k:number){
 const rows:Sample[]=[]
 for(let i=Math.max(1,history-1);i<data.length-k;i++){
  const r=data[i]
  if(data[i-Math.max(1,history-1)].ep!==r.ep||data[i+k].ep!==r.ep)continue
  const n=r.s.length,x=new Float64Array(n*(history+(history>1?1:0)))
  for(let a=0;a<history;a++)x.set(data[i+1-history+a].s,a*n)
  if(history>1)for(let j=0;j<n;j++)x[n*history+j]=r.s[j]-data[i-1].s[j]
  rows.push({r,x,prev:data[i-1].a,y:data[i+k].a})
 }
 if(!rows.length)throw Error('No complete windows. Reduce the state history or action steps.')
 return rows
}
const zeros=(h:number,w:number)=>Array.from({length:h},()=>new Float64Array(w))
function round(x:number){
 if(!Number.isFinite(x))throw Error('Unstable forecast. Inspect the input ranges.')
 return Number(x.toFixed(7))
}
function solve(g:Float64Array[],rhs:Float64Array[]){
 // Cholesky factor and triangular solves for a positive-definite ridge fit.
 const n=g.length,p=rhs[0].length
 for(let i=0;i<n;i++){
  for(let j=0;j<=i;j++){
   let sum=g[i][j]
   for(let k=0;k<j;k++)sum-=g[i][k]*g[j][k]
   if(i===j&&(!(sum>0)||!Number.isFinite(sum)))throw Error('The fit is numerically unstable.')
   g[i][j]=i===j?Math.sqrt(sum):sum/g[j][j]
  }
  for(let c=0;c<p;c++){
   let sum=rhs[i][c]
   for(let j=0;j<i;j++)sum-=g[i][j]*rhs[j][c]
   rhs[i][c]=sum/g[i][i]
  }
 }
 for(let i=n-1;i>=0;i--)for(let c=0;c<p;c++){
  let sum=rhs[i][c]
  for(let j=i+1;j<n;j++)sum-=g[j][i]*rhs[j][c]
  rhs[i][c]=sum/g[i][i]
 }
 return rhs
}
function fit(train:Sample[]){
 const N=train.length,n=train[0].x.length,p=train[0].y.length
 const [center,spread,z]=zeros(3,n)
 const [bias,expected,scale]=zeros(3,p)
 for(const {x,y,prev} of train){
  for(let j=0;j<n;j++)center[j]+=x[j]
  for(let j=0;j<p;j++){bias[j]+=y[j]-prev[j];expected[j]+=y[j]}
 }
 for(let j=0;j<n;j++)center[j]/=N
 for(let j=0;j<p;j++){expected[j]/=N;bias[j]/=N}
 for(const {x,y} of train){
  for(let j=0;j<n;j++)spread[j]+=(x[j]-center[j])**2
  for(let j=0;j<p;j++)scale[j]+=(y[j]-expected[j])**2
 }
 for(let j=0;j<n;j++){const sd=Math.sqrt(spread[j]/N);spread[j]=sd>1e-10?sd:1}
 for(let j=0;j<p;j++){scale[j]=Math.sqrt(scale[j]/N);if(scale[j]<1e-10)throw Error('A target command is constant in train. Include more varied recordings.')}
 const gram=zeros(n,n),rhs=zeros(n,p)
 for(const {x,y,prev} of train){
  for(let j=0;j<n;j++){
   z[j]=(x[j]-center[j])/spread[j]
   const g=gram[j],r=rhs[j]
   for(let k=0;k<=j;k++)g[k]+=z[j]*z[k]
   for(let k=0;k<p;k++)r[k]+=z[j]*(y[k]-prev[k]-bias[k])
  }
 }
 for(let j=0;j<n;j++)gram[j][j]+=alpha*N
 const weights=solve(gram,rhs)
 function predict({x,prev}:Sample){
  const output=new Float64Array(p)
  for(let j=0;j<n;j++){
   const v=(x[j]-center[j])/spread[j]
   for(let c=0;c<p;c++)output[c]+=v*weights[j][c]
  }
  for(let c=0;c<p;c++)output[c]+=bias[c]+prev[c]
  return output
 }
 return {scale,predict}
}
type Unit={ridge:number,hold:number,windows:number,ep:Set<number>}
function score(train:Sample[],test:Sample[],groups:Map<number,string>,actions:string[],step:number,reference?:Float64Array){
 const sources=new Set(train.map(x=>groups.get(x.r.ep)!))
 const model=fit(train),scale=reference??model.scale
 let max=-1, worst
 const tabs=new Map<string,Unit>()
 for(const s of test){
  const key=groups.get(s.r.ep)!
  if(!key||sources.has(key))throw Error('A recording appears in both splits.')
  const g=tabs.get(key)??{ridge:0,hold:0,windows:0,ep:new Set<number>()}
  tabs.set(key,g)
  g.windows++;g.ep.add(s.r.ep)
  const y=model.predict(s)
  let e=0,base=0,w=-1,index=0
  for(let j=0;j<scale.length;j++){
   const v=Math.abs(y[j]-s.y[j])/scale[j]
   e+=v;base+=Math.abs(s.prev[j]-s.y[j])/scale[j]
   if(v>w){w=v;index=j}
  }
  g.ridge+=e/scale.length;g.hold+=base/scale.length
  if(e>max){
   max=e
   worst={episode:s.r.ep,anchor:s.r.f,target:s.r.f+step,channel:actions[index],held:round(s.prev[index]),forecast:round(y[index]),recorded:round(s.y[index]),meanError:round(e/scale.length)}
  }
 }
 let r=0,bh=0
 if(!worst||!tabs.size)throw Error('No held-out forecast windows.')
 // Give each recording the same weight regardless of its length.
 const units=Array.from(tabs.values(),u=>{
  r+=u.ridge/u.windows;bh+=u.hold/u.windows
  return {episodes:[...u.ep].sort((a,b)=>a-b),windows:u.windows,ridge:round(u.ridge/u.windows),hold:round(u.hold/u.windows)}
 })
 r/=tabs.size;bh/=tabs.size
 const row={step,trainWindows:train.length,validationWindows:test.length,trainGroups:sources.size,validationGroups:tabs.size,ridge:round(r),hold:round(bh),reductionPct:bh>1e-10?round(100*(1-r/bh)):null,groupsImproved:units.filter(u=>u.ridge<u.hold).length,groups:units,scale:Array.from(scale,round),worst}
 return {row,scale,error:r,perGroup:Array.from(tabs.values(),g=>g.ridge/g.windows)}
}

// Keep the target units and validation samples fixed. The second model
// learns all prediction parameters, including feature scaling, from scratch.
function compare(base:ReturnType<typeof score>,other:ReturnType<typeof score>){
 const a=base.row,b=other.row
 const groups=a.groups.map((g,i)=>({
  episodes:g.episodes,windows:g.windows,current:g.ridge,stricter:b.groups[i].ridge,
  difference:round(other.perGroup[i]-base.perGroup[i])
 }))
 return {step:a.step,current:a.ridge,stricter:b.ridge,
  relativeChangePct:base.error>1e-10?round(100*(other.error/base.error-1)):null,
  trainWindows:a.trainWindows,keptWindows:b.trainWindows,trainGroups:a.trainGroups,keptGroups:b.trainGroups,
  validationWindows:a.validationWindows,validationGroups:a.validationGroups,scale:a.scale,groups,
  better:base.perGroup.filter((v,i)=>other.perGroup[i]<v-1e-10).length,
  worse:base.perGroup.filter((v,i)=>other.perGroup[i]>v+1e-10).length}
}
export type CutoffScore=ReturnType<typeof compare>

export function fitForecast(input:ForecastInput,exclude?:number[]){
 const {history,horizon}=input.shape
 if(!Number.isInteger(history)||history<1||history>8||!Number.isInteger(horizon)||horizon<2||horizon>64||
  input.fps!==30||input.train.length+input.validation.length>25000||input.items.length>500)
  throw Error('Use a supported 30 Hz split with 1–8 history frames and 2–64 action steps.')
 if(!input.train.length||!input.validation.length)throw Error('Include train and validation data.')
 const groups=new Map<number,string>()
 const seen=new Map<string,Clip['split']>()
 for(const c of input.items){
  if(!Number.isSafeInteger(c.episode)||c.episode<0||groups.has(c.episode)||!c.group)throw Error('Invalid or duplicate episode.')
  if(seen.has(c.group)&&seen.get(c.group)!==c.split)throw Error('A recording appears in both splits.')
  groups.set(c.episode,c.group)
  seen.set(c.group,c.split)
 }
 const layout=columns(input)
 const a=rowsFor(input,'train',layout),b=rowsFor(input,'validation',layout)
 const steps=[...new Set([1,8,horizon-1])].filter(k=>k<horizon)
 const skip=new Set(exclude),training=new Set(input.items.filter(c=>c.split==='train').map(c=>c.episode))
 for(const id of skip)if(!training.has(id))throw Error('Only training episodes can be removed for comparison.')
 const comparison:CutoffScore[]=[]
 const scores=steps.map(step=>{
  const train=samples(a,history,step),test=samples(b,history,step)
  const base=score(train,test,groups,layout.actions,step)
  if(exclude){
   const kept=train.filter(s=>!skip.has(s.r.ep))
   if(!kept.length)throw Error('No complete training windows remain at +'+step+'. Lower the wrist minimum.')
   const other=kept.length===train.length?base:score(kept,test,groups,layout.actions,step,base.scale)
   comparison.push(compare(base,other))
  }
  return base.row
 })
 return {baseline:{...layout,scores},comparison}
}
export function evaluate(input:ForecastInput){
 return fitForecast(input).baseline
}
export type Fitted=ReturnType<typeof evaluate>
export type OffsetResult=Fitted['scores'][number]
