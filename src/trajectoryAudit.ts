// Pure, offline QC for exported trajectory rows. No frame synthesis, sorting,
// interpolation or inferred robot-specific limits.
export const trajectoryLimits={maxBytes:8*1024*1024,maxRows:25_000,maxAxes:64,maxEpisodes:500,
  maxIssues:10_000,minFps:0.1,maxFps:1000} as const
type Vector=(number|null)[]
export type TrajectorySample={frame:number,time:number,action:Vector,state:Vector|null,taskIndex?:number}
export type TrajectoryIssue={
  episodeIndex:number,kind:'missing_frames'|'frame_order'|'time_order'|'timing_gap'|'invalid_vector'|
    'width_change'|'rotation_step'|'rotation_wrap'|'idle_edge'|'stuck_action'|'action_jump'|'state_jump',
  severity:'inspect'|'hold',startFrame:number,endFrame:number,startSec:number,endSec:number,
  axis:number|null,source?:'action'|'state',message:string
}
export type TrajectoryEpisode={
  actionByState?:(number|null)[],
  episodeIndex:number,frameCount:number,firstFrame:number,lastFrame:number,durationSec:number,
  fps:number|null,cadence:'provided'|'median'|'unknown',actionWidth:number,stateWidth:number|null,
  status:'clean'|'inspect'|'hold',issues:TrajectoryIssue[],samples:TrajectorySample[]
}
export type TrajectoryReport={
  version:'kinetic.trajectory.v1',format:'jsonl'|'csv',frameCount:number,episodeCount:number,
  episodes:TrajectoryEpisode[],issues:TrajectoryIssue[],synthetic:boolean
}
type Row=Record<string,unknown>
const limits=trajectoryLimits
function fail(line:number,message:string):never {
  throw Error('Line '+line+' · '+message)
}
function id(value:unknown,name:string,line:number){
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)
    fail(line,'Expected a nonnegative integer for '+name+'.')
  return value
}
function vector(value:unknown,line:number):Vector {
  if(!Array.isArray(value))return []
  if(value.length>limits.maxAxes)fail(line,'Use at most 64 axes per vector.')
  return value.map(v=>typeof v==='number'&&Number.isFinite(v)?v:null)
}
function jsonRow(raw:string,line:number):Row {
  let value:unknown
  try{value=JSON.parse(raw)}
  catch{fail(line,'Invalid JSON. Use one complete object per line with finite numeric values.')}
  if(!value||typeof value!=='object'||Array.isArray(value))fail(line,'Expected one JSON object per line.')
  return value as Row
}

// This is a numeric table format. Embedded separators and multi-line quoted
// fields are outside the supported CSV dialect and are never silently joined.
function cells(raw:string,line:number){
  if(raw.length>65536)fail(line,'A CSV row exceeds 65,536 characters.')
  return raw.split(',').map(cell=>{
    const value=cell.trim()
    if(!value.includes('"'))return value
    if(!/^"[^"]*"$/.test(value))fail(line,'Use a simple numeric CSV without embedded quotes or commas.')
    return value.slice(1,-1).trim()
  })
}
const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
function csvReader(header:string,line:number){
  const columns=cells(header,line)
  if(new Set(columns).size!==columns.length||columns.includes(''))fail(line,'Use unique nonempty CSV column names.')
  const required=['episode_index','frame_index','timestamp']
  if(required.some(key=>!columns.includes(key)))fail(line,'Expected CSV columns episode_index, frame_index, timestamp and action.0.')
  const indices=(key:string)=>{
    const names=columns.filter(x=>x.startsWith(key+'.'))
    if(names.length>limits.maxAxes)fail(line,'Use at most 64 axes per vector.')
    const indexes=names.map((_,i)=>columns.indexOf(key+'.'+i))
    if(indexes.some(i=>i<0))
      fail(line,'Number '+key+' columns consecutively from .0 to at most .63.')
    return indexes
  }
  const action=indices('action'),state=indices('observation.state')
  if(!action.length)fail(line,'Expected numeric CSV axes named action.0, action.1 and so on.')
  const [episodeIndex,frameIndex,timestamp,task]=[...required,'task_index'].map(c=>columns.indexOf(c))
  const synthetic=columns.indexOf('synthetic')
  return (raw:string,n:number):Row=>{
    const fields=cells(raw,n)
    if(fields.length!==columns.length)fail(n,'The number of fields differs from the CSV header.')
    const get=(i:number)=>decimal.test(fields[i])?Number(fields[i]):null
    return {episode_index:get(episodeIndex),frame_index:get(frameIndex),timestamp:get(timestamp),
      action:action.map(get),...(state.length?{'observation.state':state.map(get)}:{}),
      ...(task>=0?{task_index:get(task)}:{}),synthetic:synthetic>=0&&/^(1|true)$/i.test(fields[synthetic])}
  }
}

function median(values:number[]){
  values.sort((a,b)=>a-b)
  const i=values.length>>1
  return values.length%2?values[i]:values[i-1]/2+values[i]/2
}
function modalWidth(samples:TrajectorySample[],key:'action'|'state'){
  const counts=new Map<number,number>()
  for(const sample of samples){
    const width=sample[key]?.length
    if(width)counts.set(width,1+(counts.get(width)??0))
  }
  let best=0,count=0
  for(const [width,n] of counts)if(n>count){best=width;count=n}
  return best
}
const short=(x:number)=>Number(x.toPrecision(5)).toString()
const near=(a:number,b:number)=>Math.abs(a-b)<=32*Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b))

// Robust comparison of active changes. Quantized zeros carry no motion scale.
export function motionThreshold(steps:number[],floor:number,range:number){
 const active=steps.filter(x=>x>floor).sort((a,b)=>a-b)
 const typical=active.length>=8?median(active):0
 const mad=typical?median(active.map(delta=>Math.abs(delta-typical))):0
 const upper=active.length>=20?active[Math.floor(.90*(active.length-1))]:0
 const limit=Math.max(8*typical,typical+8*1.4826*mad,2*upper,.10*range,floor)
 return {count:active.length,typical,limit}
}

function episode(episodeIndex:number,samples:TrajectorySample[],configured:number|undefined,all:TrajectoryIssue[]):TrajectoryEpisode {
  const issues:TrajectoryIssue[]=[]
  const add=(kind:TrajectoryIssue['kind'],severity:TrajectoryIssue['severity'],a:TrajectorySample,b:TrajectorySample,
    message:string,axis:number|null=null,source?:'action'|'state')=>{
    if(all.length>=limits.maxIssues)throw Error('More than 10,000 findings. Split the file into smaller groups of episodes.')
    const issue:TrajectoryIssue={episodeIndex,kind,severity,axis,...(source?{source}:{}),message,startSec:a.time,endSec:b.time,
      startFrame:kind==='missing_frames'?a.frame+1:a.frame,endFrame:kind==='missing_frames'?b.frame-1:b.frame}
    issues.push(issue)
    all.push(issue)
  }
  const actionWidth=modalWidth(samples,'action')
  const stateWidth=samples.some(s=>s.state!==null)?modalWidth(samples,'state'):null
  const periods:number[]=[]
  let min=samples[0].time,max=min
  for(let i=1;i<samples.length;i++){
    const a=samples[i-1],b=samples[i]
    min=Math.min(min,b.time);max=Math.max(max,b.time)
    if(b.frame===a.frame+1&&b.time>a.time)periods.push(b.time-a.time)
  }
  const period=configured!==undefined?1/configured:periods.length?median(periods):0
  const fps=period>0&&Number.isFinite(1/period)?configured??1/period:null
  const cadence=configured!==undefined?'provided':fps===null?'unknown':'median'
  const gapCheck=!!period&&(configured!==undefined||periods.length>=3)
  const valid:boolean[]=[],connected:boolean[]=[]
  for(const [i,b] of samples.entries()){
    let good=true
    for(const key of ['action','state'] as const){
      const width=key==='action'?actionWidth:stateWidth
      if(width===null)continue
      const values=b[key]
      if(!values?.length){
        add('invalid_vector','hold',b,b,'Missing or empty '+key+' vector.',null,key)
        good=false
        continue
      }
      if(values.length!==width){
        add('width_change','hold',b,b,'Expected '+width+' '+key+' axes, found '+values.length+'.',null,key)
        good=false
      }
      const invalid=values.indexOf(null)
      if(invalid!==-1){
        add('invalid_vector','hold',b,b,'The '+key+' vector has a missing or non-finite value at axis '+invalid+'.',invalid,key)
        good=false
      }
    }
    valid.push(good)
    if(!i){connected.push(false);continue}
    const a=samples[i-1],df=b.frame-a.frame,dt=b.time-a.time
    if(df>1)add('missing_frames','hold',a,b,(df-1)+' missing frame'+(df===2?'':'s')+' between '+a.frame+' and '+b.frame+'.')
    if(df<=0)add('frame_order','hold',a,b,df===0?'The frame index repeats.':'The frame index moves backwards.')
    if(dt<=0)add('time_order','hold',a,b,dt===0?'The timestamp repeats.':'The clock moves backwards.')
    if(gapCheck&&dt>1.6*period)add('timing_gap','hold',a,b,
      'Observed '+short(dt)+' s between rows, expected about '+short(period)+' s.')
    connected.push(good&&valid[i-1]&&df===1&&dt>0&&dt>=0.5*period&&dt<=1.6*period&&a.taskIndex===b.taskIndex)
  }
  // Do not infer stillness from an unchanged command alone. Only count
  // adjacent, valid, task-consistent rows with an exact match on BOTH vectors.
  if(stateWidth&&samples.length>=6){
    const same=(i:number)=>connected[i]&&(['action','state'] as const).every(key=>
      samples[i][key]!.every((v,j)=>v===samples[i-1][key]![j]))
    const last=samples.length-1
    let left=0,right=last
    while(left<last&&same(left+1))left++
    while(right>left&&same(right))right--
    for(const [i,j] of [[0,left],[right,last]]){
      const a=samples[i],b=samples[j]
      if((i===0?connected[j+1]:connected[i])&&j-i>=5&&b.time-a.time>=.5-1e-6)add('idle_edge','inspect',a,b,
        'Action and state are identical for '+short(b.time-a.time)+' s at the '+(i===0?'start':'end')+'. Check whether this dwell matters.',null)
    }
  }
  // Use absolute adjacent changes in each channel's own units. Never combine
  // position, rotation and grip channels into an uncalibrated vector norm.
  for(const key of ['action','state'] as const){
    const width=key==='action'?actionWidth:stateWidth
    for(let axis=0;axis<(width??0);axis++){
      const steps:number[]=[],indexes:number[]=[]
      let scale=1
      for(let i=1;i<samples.length;i++){
        if(!connected[i])continue
        const a=samples[i-1][key]![axis]!,b=samples[i][key]![axis]!
        const change=Math.abs(b-a)
        if(!Number.isFinite(change)){
          add('invalid_vector','hold',samples[i-1],samples[i],key+' axis '+axis+' difference exceeds the numeric range.',axis,key)
          continue
        }
        scale=Math.max(scale,Math.abs(a),Math.abs(b))
        steps.push(change);indexes.push(i)
      }
      if(steps.length<8)continue
      // Stationary/quantized joints can have a zero median and zero MAD.
      // Compare motion to motion. For sparse channels only flag an isolated
      // excursion, never treat a normal binary open/close command as a spike.
      const floor=32*Number.EPSILON*scale
      let low=Infinity,high=-Infinity
      for(const row of samples){const v=row[key]?.[axis];if(v!=null){low=Math.min(low,v);high=Math.max(high,v)}}
      const {count,limit,typical}=motionThreshold(steps,floor,high-low)
      if(!count)continue
      for(let j=0;j<steps.length;j++){
        if(steps[j]<=limit)continue
        const start=indexes[j]-1
        let peak=steps[j]
        while(j+1<steps.length&&indexes[j+1]===indexes[j]+1&&steps[j+1]>limit){
          peak=Math.max(peak,steps[++j])
        }
        if(count<8&&(indexes[j]-start!==2||!near(samples[start][key]![axis]!,samples[indexes[j]][key]![axis]!)))continue
        add(key==='action'?'action_jump':'state_jump','inspect',samples[start],samples[indexes[j]],
          (key==='action'?'Action':'State')+' axis '+axis+' changed by '+short(peak)+
          ' per step. Active median '+short(typical)+', review threshold '+short(limit)+'.',axis,key)
      }
    }
  }
  // A steady setpoint can be intentional. Require independent variation in
  // the state trace before surfacing a repeated action as an advisory.
  if(stateWidth){
    let start=0,moving=0
    for(let i=1;i<=samples.length;i++){
      if(connected[i]&&samples[i].action.every((v,j)=>near(v!,samples[start].action[j]!))){
        if(samples[i].state!.some((v,j)=>!near(v!,samples[i-1].state![j]!)))moving++
        continue
      }
      const a=samples[start],b=samples[i-1]
      if(i-start>=6&&b.time-a.time>=0.5-1e-9&&moving>=3)
        add('stuck_action','inspect',a,b,'Action unchanged for '+short(b.time-a.time)+' s while state changed on '+
          moving+' steps. Check for a deliberate hold or repeated commands.',null,'action')
      start=i;moving=0
    }
  }
  const status=issues.some(x=>x.severity==='hold')?'hold':issues.length?'inspect':'clean'
  return {episodeIndex,frameCount:samples.length,firstFrame:samples[0].frame,lastFrame:samples.at(-1)!.frame,
    durationSec:max-min,fps,cadence,actionWidth,stateWidth,status,issues,samples}
}

export function auditTrajectory(text:string,options:{fps?:number}={}):TrajectoryReport {
  if(options.fps!==undefined&&(!Number.isFinite(options.fps)||options.fps<limits.minFps||options.fps>limits.maxFps))
    throw Error('Expected a frame rate between 0.1 and 1000 Hz.')
  if(text.length>limits.maxBytes||new TextEncoder().encode(text).length>limits.maxBytes)
    throw Error('Use a trajectory file no larger than 8 MiB.')
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/)
  const first=lines.findIndex(line=>line.trim())
  if(first<0)throw Error('No trajectory rows found. Choose a JSONL or CSV file.')
  const format=/^[{\[]/.test(lines[first].trim())?'jsonl':'csv'
  const read=format==='csv'?csvReader(lines[first],first+1):jsonRow
  const groups=new Map<number,TrajectorySample[]>()
  let frameCount=0,synthetic=false
  for(let i=first+Number(format==='csv');i<lines.length;i++){
    if(!lines[i].trim())continue
    if(++frameCount>limits.maxRows)throw Error('Use at most 25,000 trajectory rows.')
    const line=i+1,row=read(lines[i],line)
    if(row.synthetic===true)synthetic=true
    const index=id(row.episode_index,'episode_index',line),frame=id(row.frame_index,'frame_index',line)
    const time=row.timestamp
    if(typeof time!=='number'||!Number.isFinite(time)||Math.abs(time)>Number.MAX_SAFE_INTEGER)
      fail(line,'Expected a finite timestamp in seconds.')
    if(!Object.hasOwn(row,'action'))fail(line,'Missing the required action array.')
    const action=vector(row.action,line)
    const state=Object.hasOwn(row,'observation.state')?vector(row['observation.state'],line):null
    const task=row.task_index===undefined?{}:{taskIndex:id(row.task_index,'task_index',line)}
    const samples=groups.get(index)??[]
    samples.push({frame,time,action,state,...task})
    groups.set(index,samples)
    if(groups.size>limits.maxEpisodes)throw Error('Use at most 500 episodes per file.')
  }
  if(!frameCount)throw Error('No trajectory rows found below the CSV header.')
  const issues:TrajectoryIssue[]=[]
  const episodes=Array.from(groups,([index,rows])=>episode(index,rows,options.fps,issues))
  return {version:'kinetic.trajectory.v1',format,frameCount,episodeCount:episodes.length,episodes,issues,synthetic}
}

export function trajectoryIssuesCsv(report:TrajectoryReport){
  const header='episode_index,kind,severity,start_frame,end_frame,start_sec,end_sec,axis,message'
  const rows=report.issues.map(i=>[i.episodeIndex,i.kind,i.severity,i.startFrame,i.endFrame,i.startSec,
    i.endSec,i.axis??'','"'+i.message.replaceAll('"','""')+'"'].join(','))
  return [header,...rows].join('\r\n')+'\r\n'
}

export function trajectoryDemo():string {
  const rows:string[]=[]
  const round=(v:number)=>Number(v.toFixed(6))
  for(let e=0;e<4;e++)for(let i=0;i<60;i++){
    if(e===1&&i>=20&&i<=22)continue
    const k=e===2&&i>=15?Math.max(15,i-22):i
    const action=[.4*(1-Math.cos(k*Math.PI/60)),k*.003,k*.006]
    if(e===3&&i===32)action[1]+=.7
    rows.push(JSON.stringify({synthetic:true,episode_index:e,frame_index:i,timestamp:round(i/30),task_index:0,
      action:action.map(round),'observation.state':[.39*(1-Math.cos(i*Math.PI/62)),i*.002,i*.005].map(round)}))
  }
  return rows.join('\n')+'\n'
}
