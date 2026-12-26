import {unpack,evidenceDigest} from './archive.ts'
import {measurements,type QAReport} from './qa.ts'

export type DeliveryCheck=Awaited<ReturnType<typeof reconcile>>
type Read=()=>Promise<string>
export async function reconcile(report:QAReport,entries:Read[],acceptedOnly=false,
 options:{signal?:AbortSignal,progress?:(count:number)=>void}={}){
 const allowed=new Set(report.eligibleIds)
 const expected=new Map(report.rows.filter(r=>!acceptedOnly||allowed.has(r.id)).map(r=>[r.id,r]))
 const seen=new Set<string>(),matched:string[]=[],changed:string[]=[],extra:string[]=[],duplicate:string[]=[]
 const unreadablePositions:number[]=[]
 for(const [i,read] of entries.entries()){
  options.signal?.throwIfAborted()
  try{
   const take=await unpack(await read())
   if(seen.has(take.id)){duplicate.push(take.id);continue}
   seen.add(take.id)
   const row=expected.get(take.id)
   if(!row){extra.push(take.id);continue}
   const {evidenceSha256,integrity,...fields}=row
   const actual=measurements(take)
   if(await evidenceDigest(take)!==evidenceSha256||JSON.stringify(actual)!==JSON.stringify(fields))
    changed.push(take.id)
   else matched.push(take.id)
  }catch{unreadablePositions.push(i+1)}
  finally{options.progress?.(i+1)}
 }
 options.signal?.throwIfAborted()
 const missing=[...expected.keys()].filter(id=>!seen.has(id))
 return {version:'kinetic.qa-check.v1',scope:acceptedOnly?'accepted':'all',reportSha256:report.sha256,
  ok:expected.size>0&&matched.length===expected.size&&!unreadablePositions.length&&!duplicate.length&&!extra.length,
  expected:expected.size,examined:entries.length,matched:matched.length,unreadable:unreadablePositions.length,unreadablePositions,
  missing:missing.sort(),changed:changed.sort(),extra:extra.sort(),duplicate:duplicate.sort()}
}

export function verifyFiles(report:QAReport,files:File[],acceptedOnly=false,options?:Parameters<typeof reconcile>[3]){
 return reconcile(report,files.map(file=>async()=>{
  if(file.size>32*1024*1024||!file.name.endsWith('.kinetic.json'))throw Error('Invalid evidence file')
  return file.text()
 }),acceptedOnly,options)
}
