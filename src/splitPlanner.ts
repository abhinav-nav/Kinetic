import type {Dataset} from './desk.ts'
import type {WindowShape} from './actionWindows.ts'
import {plan,taskCoverage} from './training.ts'
import {gripTargets} from './grips.ts'
import {reviewWork} from './reviewQueue.ts'
import {cameraRoles} from './recordingLayout.ts'

export type Goal='forecast'|'study'
type Split='train'|'validation'
type Role='motion'|'return'|'place'
type Target={split:Split,role:Role,need:number}
type Report=ReturnType<typeof plan>
type Window={role:Role,frame:number,anchors:number}
type Candidate={episode:number,n:number,split:Split,group:string,rows:number,windows:Window[]}
export type Suggestion=Candidate&{frame:number,camera:number}
const forecast:Target[]=[{split:'train',role:'motion',need:1},{split:'validation',role:'motion',need:1}]
const study:Target[]=[{split:'train',role:'return',need:2},{split:'train',role:'place',need:2},
 {split:'validation',role:'return',need:1}]

// Mirror forecast.py samples() and selections() at the longest required
// offset. A grip constrains the target but the history can predate the grip.
export function usableAnchors(first:number,end:number,{history,horizon}:WindowShape,grip?:{first:number,endExclusive:number}){
 if(horizon<2)return 0
 const begin=Math.max(first+Math.max(1,history-1),grip?.first??first)
 return Math.max(0,Math.min(end,grip?.endExclusive??end)-begin-horizon+1)
}

function candidates(data:Dataset,result:Report,shape:WindowShape){
 const byEpisode=new Map<number,Candidate>()
 for(const [n,item] of result.items.entries()){
  const {split,first,endExclusive,episode,group,rows}=item
  if(split==='omit')continue
  const anchors=usableAnchors(first,endExclusive,shape)
  if(!anchors)continue
  const frame=data.field!.annotations!.labels[n].events[0].frame
  byEpisode.set(episode,{episode,n,split,group,rows,windows:[{role:'motion',frame,anchors}]})
 }
 for(const g of gripTargets(data,result)){
  const x=byEpisode.get(g.episode_index)
  if(!x)continue
  const item=result.items[x.n]
  const anchors=usableAnchors(item.first,item.endExclusive,shape,g)
  if(anchors)x.windows.push({role:g.verb==='return'?'return':'place',frame:g.frame,anchors})
 }
 return [...byEpisode.values()]
}

function hits(c:Candidate,t:Target){
 return t.split===c.split&&c.windows.some(w=>w.role===t.role)
}
function count(cases:Candidate[],t:Target){
 return new Set(cases.filter(c=>hits(c,t)).map(c=>c.group)).size
}

export function forecastCoverage(data:Dataset,result:Report,shape:WindowShape){
 const cases=candidates(data,result,shape)
 return {forecast:forecast.every(t=>count(cases,t)>=t.need),
  study:data.field!.pack.robot==='ur5'&&study.every(t=>count(cases,t)>=t.need)}
}

// In each recording, retain the shortest selection for each set of roles.
// Then combine recordings, capping each count at its goal. At most 18 totals
// for the UR5 study, even if there are hundreds of eligible recordings.
// Existing groups count once per role. Source order breaks equal-cost ties.
function minimumReviews(current:Candidate[],ready:Candidate[],targets:Target[]){
 type Option={counts:number[],picks:Candidate[]}
 const groups=new Map<string,Candidate[]>()
 for(const row of [...current,...ready].sort((a,b)=>a.n-b.n)){
  if(!groups.has(row.group))groups.set(row.group,[])
  groups.get(row.group)!.push(row)
 }
 const included=new Set(current)
 function keep(pool:Map<string,Option>,counts:number[],picks:Candidate[]){
  const key=counts.join(','),old=pool.get(key)
  if(!old||old.picks.length>picks.length)pool.set(key,{counts,picks})
 }
 let totals=new Map<string,Option>()
 keep(totals,targets.map(()=>0),[])
 for(const group of groups.values()){
  const options=new Map<string,Option>()
  keep(options,targets.map(t=>Number(group.some(c=>included.has(c)&&hits(c,t)))),[])
  for(const c of group){
   if(included.has(c))continue
   for(const opt of [...options.values()]){
    keep(options,targets.map((t,i)=>hits(c,t)?1:opt.counts[i]),[...opt.picks,c])
   }
  }
  const next=new Map<string,Option>()
  // Preserve earlier candidates on ties by carrying no-change options first.
  for(const choice of options.values())for(const total of totals.values()){
   keep(next,targets.map((t,i)=>Math.min(t.need,total.counts[i]+choice.counts[i])),[...total.picks,...choice.picks])
  }
  totals=next
 }
 // If coverage is impossible, offer the shortest route to the reachable
 // counts and explicitly report the remaining gaps.
 const max=targets.map(t=>Math.min(t.need,count([...current,...ready],t)))
 return totals.get(max.join(','))!.picks
}

export function reviewPlan(data:Dataset,shape:WindowShape,trim:boolean,goal:Goal){
 const config={semantic:true,pending:false,trim,windows:shape}
 const report=plan(data,config)
 const current=candidates(data,report,shape)
 const targets=goal==='study'?study:forecast
 // A motion-only keep is still waiting for its semantic review. Allow it
 // through the draft gate on a private copy solely to obtain its bounds.
 // No confirmation is constructed and this copy never enters an export.
 const work=reviewWork(data,true).filter(x=>x.state==='ready'&&!data.checks[x.id]?.flag)
 const ids=new Set(work.map(x=>x.id))
 const checks={...data.checks}
 for(const {id} of work)if(checks[id]?.decision==='keep')delete checks[id]
 const potential=plan({...data,checks},{...config,pending:true})
 const ready=candidates(data,potential,shape).filter(x=>ids.has(x.episode))
 const meters=targets.map(t=>({...t,current:count(current,t),available:count([...current,...ready],t)}))
 const camera=cameraRoles(data.field!.pack).wrist
 const picks=minimumReviews(current,ready,targets)
 const suggestions:Suggestion[]=picks.map(c=>{
  // Pin a grip that contributes to an unmet role, preferring a return
  // over an earlier placement when both roles can use this recording.
  const others=[...current,...picks.filter(x=>x!==c)]
  const roles=targets.filter(t=>hits(c,t)&&count(others,t)<t.need&&!others.some(x=>x.group===c.group&&hits(x,t)))
  const windows=roles.map(t=>c.windows.find(w=>w.role===t.role)!)
  const frame=windows[0].role==='motion'?(c.windows.find(w=>w.role==='return')?.frame??windows[0].frame):windows[0].frame
  return {...c,windows:windows.sort((a,b)=>a.frame-b.frame),frame,camera}
 })
 const coverage=taskCoverage(data,report)
 const labels=data.field!.annotations!.labels
 // Keep exact phrase lookup separate from the optimizer. A validation
 // instruction never changes group assignment, ranking or window counts.
 const matches=new Map<string,Suggestion>()
 for(const row of ready){
  if(row.split!=='train')continue
  const text=labels[row.n].proposed.instruction
  if(matches.has(text))continue
  const frame=row.windows.find(w=>w.role==='return')?.frame??row.windows[0].frame
  matches.set(text,{...row,frame,camera})
 }
 const absent=coverage.validationOnly.filter(g=>!potential.items.some((x,i)=>x.split==='train'&&labels[i].proposed.instruction===g.instruction))
 return {meters,suggestions,coverage,absent,matches,rows:report.rows,train:report.train,validation:report.validation,
  projected:report.rows+suggestions.reduce((v,c)=>v+c.rows,0),
  blocked:meters.some(t=>t.available<t.need),complete:meters.every(t=>t.current>=t.need),
  unit:report.items.every(i=>i.group.startsWith('source:'))?'recordings':
   report.items.every(i=>i.group.startsWith('episode:'))?'episodes':'groups'}
}
