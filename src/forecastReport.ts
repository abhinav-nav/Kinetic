import type {Dataset} from './desk.ts'
import {forecastTables,type Options} from './training.ts'
import {digest} from './fileDigest.ts'
import {alpha,type Fitted,type ForecastInput} from './commandForecast.ts'
import reference from './forecast.json'

// The manifest is hashed before copying numeric rows into an isolated worker.
// Tasks, notes, camera bytes, credentials and labels are never fit inputs.
export async function prepareForecast(data:Dataset,options:Options,withMedia:boolean){
 const {manifest:m,train,validation}=forecastTables(data,options,withMedia)
 const shape=m.options.windows!
 const manifestSha256=await digest(new TextEncoder().encode(JSON.stringify(m,null,2)).buffer)
 const items=m.items.flatMap(({episode,group,first,endExclusive,split})=>
  split==='omit'?[]:[{episode,group,first,endExclusive,split}])
 const groupUnit=items.every(i=>i.group.startsWith('source:'))?'recording':
  items.every(i=>i.group.startsWith('episode:'))?'episode':'mixed'
 const input:ForecastInput={robot:m.robot,actions:m.actions,states:m.states,fps:m.fps,shape,items,train,validation}
 const provenance={repo:m.repo,revision:m.revision,run:m.semantics!.run,manifestSha256,draft:m.draft,groupUnit,
  fps:m.fps,history:shape.history,horizon:shape.horizon}
 return {input,provenance}
}

export function forecastReport(prepared:Awaited<ReturnType<typeof prepareForecast>>,result:Fitted){
 const {version,method,hold,error,limits}=reference
 return {version,alpha,method,hold,error,limits,datasets:{local:{...prepared.provenance,...result}}}
}
export type LocalReport=ReturnType<typeof forecastReport>

// forecast.py distinguishes integer IDs/counts from floating measurements.
// Preserve a decimal point even when a measurement rounds to e.g. 0.0.
// Quote all strings with JSON.stringify, including publisher and channel names.
const continuous=new Set(['alpha','scale','hold','ridge','reductionPct','held','forecast','recorded','meanError'])
export function forecastJSON(report:LocalReport){
 function value(x:unknown,key:string):string{
  if(Array.isArray(x))return '['+x.map(item=>value(item,key)).join(',')+']'
  if(x!==null&&typeof x==='object')return '{'+Object.entries(x).map(([k,v])=>JSON.stringify(k)+':'+value(v,k)).join(',')+'}'
  if(typeof x==='number'){
   if(!Number.isFinite(x))throw Error('Forecast contains a non-finite measurement.')
   if(continuous.has(key)&&Number.isInteger(x)&&Math.abs(x)<1e21)return x.toFixed(1)
  }
  return JSON.stringify(x)
 }
 return value(report,'')+'\n'
}

// Compare against an independently computed result for the open selection.
// Never accept commands, filenames, options or frame references from a report.
function matches(expected:unknown,received:unknown,key=''):boolean{
 if(typeof expected==='number'){
  if(typeof received!=='number'||!Number.isFinite(received))return false
  return continuous.has(key)?Math.abs(expected-received)<=1e-6:expected===received
 }
 if(Array.isArray(expected))return Array.isArray(received)&&expected.length===received.length&&
  expected.every((item,i)=>matches(item,received[i],key))
 if(expected!==null&&typeof expected==='object'){
  if(received===null||typeof received!=='object'||Array.isArray(received))return false
  const entries=Object.entries(expected)
  return entries.length===Object.keys(received).length&&entries.every(([k,v])=>Object.hasOwn(received,k)&&
   matches(v,(received as Record<string,unknown>)[k],k))
 }
 return expected===received
}

export async function verifyForecast(current:LocalReport,file:Blob){
 if(file.size>2*1024*1024||!file.size)throw Error('Choose a forecast report under 2 MiB.')
 let raw:unknown
 try{raw=JSON.parse(await file.text())}
 catch{throw Error('Choose the JSON report for one split.')}
 const prior=(raw as {datasets?:{local?:{manifestSha256?:unknown}}}|null)?.datasets?.local
 if(typeof prior?.manifestSha256!=='string')throw Error('Choose the JSON report for one split.')
 if(prior.manifestSha256!==current.datasets.local.manifestSha256)
  throw Error('Different split. Check the recording, decisions, trim, window size and camera option.')
 if(!matches(current,raw))throw Error('The split ID matches but the report differs from the local fit.')
 return current.datasets.local.scores.length
}
