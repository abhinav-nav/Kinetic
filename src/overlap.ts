import {reviewFile,type Dataset} from './desk.ts'
import {plan} from './training.ts'
import {digest} from './fileDigest.ts'

export type Scope={semantic:boolean,trim:boolean}
type Part='train'|'validation'
type Trace={
 episode:number,group:number,signal:string|null,cameras:string[],
 split:Part|'omit',first:number,endExclusive:number,rows:number
}
type Selection={
 fieldSha256:string,reviewSha256:string,scope:Scope&{pending:boolean},episodes:number,
 rows:number,train:number,validation:number,unreviewed:number,traces:Trace[]
}
type Link={here:number,there:number,signal:boolean,clip:string|null}
export type Exposure={
 episode:number,group:number,partition:Part,first:number,endExclusive:number,
 rows:number,cross:boolean,identical:number,crossIdentical:number,
 otherEpisode:number,otherPartition:Part,otherGroup:number,
 match:'both'|'motion'|'camera'|'linked',evidence:Link,frame:number,camera:number
}
export type Overlap=ReturnType<typeof compare>
export type Result=Awaited<ReturnType<typeof compareSplits>>
const hash=(value:unknown)=>digest(new TextEncoder().encode(JSON.stringify(value)).buffer)

// Only a full, exact trace can support counting repeated action rows. Match
// physical columns by name, never by position, episode ID, task or file path.
export async function fingerprint(data:Dataset){
 const p=data.field!.pack
 function order(names:string[]){
  if(new Set(names).size!==names.length)return null
  const sorted=[...names].sort()
  return {names:sorted,slots:sorted.map(name=>names.indexOf(name))}
 }
 const a=order(p.actions),s=order(p.states)
 const reviewSha256=await hash(reviewFile(data))
 const fieldSha256=data.field!.manifestHash??data.field!.pinnedSha256
 if(!fieldSha256)throw Error('Reopen the original recording to verify its manifest.')
 const signals:(string|null)[]=[]
 for(const ep of data.report.episodes){
  if(!a||!s||ep.samples.some(r=>!r.state||r.action.includes(null)||r.state.includes(null))){
   signals.push(null)
   continue
  }
  const samples=ep.samples.map(r=>[r.frame,r.time,a.slots.map(i=>r.action[i]),s.slots.map(i=>r.state![i])])
  signals.push(await hash([p.fps,a.names,s.names,samples]))
 }
 return {signals,fieldSha256,reviewSha256}
}

function selection(data:Dataset,ids:Awaited<ReturnType<typeof fingerprint>>,scope:Selection['scope']):Selection{
 const split=plan(data,scope)
 const first=new Map<string,number>()
 const count=(part:Part)=>split.items.reduce((n,r)=>n+(r.split===part?r.rows:0),0)
 const traces=split.items.map((item,i)=>{
  const {episode,group,cameras,split,rows,first:start,endExclusive}=item
  if(!first.has(group))first.set(group,episode)
  return {episode,group:first.get(group)!,signal:ids.signals[i],cameras:cameras.map(c=>c.sha256),
   split,rows,first:start,endExclusive}
 })
 return {fieldSha256:ids.fieldSha256,reviewSha256:ids.reviewSha256,scope,episodes:traces.length,
  rows:split.rows,train:count('train'),validation:count('validation'),unreviewed:split.pending,traces}
}

function intersection(a:Trace,b:Trace){
 return Math.max(0,Math.min(a.endExclusive,b.endExclusive)-Math.max(a.first,b.first))
}
function union(ranges:[number,number][]){
 let n=0,end=0
 for(const [a,b] of ranges.sort((l,r)=>l[0]-r[0])){
  n+=Math.max(0,b-Math.max(end,a))
  end=Math.max(end,b)
 }
 return n
}
function identity(a:Trace,b:Trace,cameras:Set<string>):Link|null{
 const signal=!!a.signal&&a.signal===b.signal
 const clip=a.cameras.find(c=>cameras.has(c))??null
 return signal||clip?{here:a.episode,there:b.episode,signal,clip}:null
}

function compare(here:Selection,there:Selection){
 const active=(t:Trace):t is Trace&{split:Part}=>t.split!=='omit'&&t.rows>0
 const left=here.traces.filter(active),right=there.traces.filter(active)
 // Use numeric group IDs local to each side. An excluded cut can still
 // connect the selected siblings of a known recording. Its rows never count.
 const shared=new Map<number,Map<number,Link>>()
 const cameras=new Map(there.traces.map(t=>[t.episode,new Set(t.cameras)]))
 for(const a of here.traces)for(const b of there.traces){
  const link=identity(a,b,cameras.get(b.episode)!)
  if(!link)continue
  const peers=shared.get(a.group)??new Map<number,Link>()
  const prior=peers.get(b.group)
  if(!prior||link.signal&&link.clip)peers.set(b.group,link)
  shared.set(a.group,peers)
 }
 const matches:Exposure[]=[]
 const affected=new Set<number>(),crossed=new Set<number>()
 for(const a of left){
  const peers=shared.get(a.group)
  if(!peers)continue
  const overlap:[number,number][]=[],crossing:[number,number][]=[]
  let strongest:Exposure|undefined,rank=-1
  for(const b of right){
   const bridge=peers.get(b.group)
   if(!bridge)continue
   const direct=identity(a,b,cameras.get(b.episode)!)
   const cross=a.split!==b.split
   const same=direct?.signal&&intersection(a,b)
   if(same){
    const span:[number,number]=[Math.max(a.first,b.first),Math.min(a.endExclusive,b.endExclusive)]
    overlap.push(span)
    if(cross)crossing.push(span)
   }
   const score=(cross?16:0)+(same?8:0)+(direct?.signal?4:0)+(direct?.clip?2:0)
   if(score<=rank)continue
   rank=score
   strongest={episode:a.episode,group:a.group,partition:a.split,first:a.first,endExclusive:a.endExclusive,rows:a.rows,
    cross,identical:0,crossIdentical:0,otherEpisode:b.episode,otherGroup:b.group,otherPartition:b.split,
    match:direct?.signal?direct.clip?'both':'motion':direct?'camera':'linked',
    evidence:direct??bridge,frame:same?Math.max(a.first,b.first):a.first,
    camera:direct?.clip?a.cameras.indexOf(direct.clip):0}
  }
  if(!strongest)continue
  strongest.identical=union(overlap)
  strongest.crossIdentical=union(crossing)
  affected.add(a.group)
  if(strongest.cross)crossed.add(a.group)
  matches.push(strongest)
 }
 matches.sort((a,b)=>Number(b.cross)-Number(a.cross)||b.crossIdentical-a.crossIdentical||b.rows-a.rows||a.episode-b.episode)
 const count=(fn:(m:Exposure)=>number)=>matches.reduce((n,row)=>n+fn(row),0)
 const affectedRows=count(m=>m.rows),crossRows=count(m=>m.cross?m.rows:0)
 const repeatRows=count(m=>m.identical),crossRepeatRows=count(m=>m.crossIdentical)
 const excluded=here.traces.filter(t=>affected.has(t.group)).map(t=>t.episode)
 const retained=left.filter(t=>!affected.has(t.group))
 const remaining=(part:Part)=>retained.reduce((n,r)=>n+(r.split===part?r.rows:0),0)
 return {
  version:'kinetic.overlap.v1' as const,
  method:'Exact episode motion or a common camera SHA-256 links groups. Counts use active rows on the open side, once per row. An opposite partition takes precedence. One strongest example per episode.',
  here,there,summary:{affectedRows,crossRows,repeatRows,crossRepeatRows,groups:affected.size,crossGroups:crossed.size,
   remainingTrain:remaining('train'),remainingValidation:remaining('validation')},
  matches,excluded
 }
}

export async function compareSplits(left:Dataset,right:Dataset,scope:Scope){
 if(!left.field||!right.field||left.report.synthetic||right.report.synthetic)
  throw Error('Choose a recorded LeRobot project. Action logs do not have training partitions.')
 const a=await fingerprint(left),b=await fingerprint(right)
 const compareAt=(pending:boolean)=>compare(selection(left,a,{...scope,pending}),
  selection(right,b,{semantic:scope.semantic&&!!right.field?.annotations,trim:scope.trim,pending}))
 return {reviewed:compareAt(false),draft:compareAt(true)}
}

// Build a distinct copy. Neither source changes. Preserve flags (which already
// block export) and notes. Exclusions cannot bypass the original split gates.
export function filteredCopy(data:Dataset,result:Overlap):Dataset{
 const excluded=new Set(result.excluded)
 if(!result.matches.length||!result.summary.remainingTrain&&!result.summary.remainingValidation)
  throw Error('No separate selection remains after removing these recording groups.')
 const checks={...data.checks}
 for(const id of excluded){
  if(checks[id]?.flag)continue
  checks[id]={decision:'exclude',note:checks[id]?.note}
 }
 const next={...data,project:undefined,tabSave:undefined,checks}
 const split=plan(next,result.here.scope)
 const retained=split.items.filter(row=>row.rows)
 const sum=(part:Part)=>retained.reduce((n,row)=>n+(row.split===part?row.rows:0),0)
 if(sum('train')!==result.summary.remainingTrain||sum('validation')!==result.summary.remainingValidation||
    retained.some(r=>excluded.has(r.episode)))throw Error('Selection changed. Run the comparison again.')
 next.episode=split.items.findIndex(row=>row.rows)
 return next
}
