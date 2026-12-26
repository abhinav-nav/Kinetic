import {lstat,readFile,readdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {unpack,evidenceDigest} from '../src/archive.ts'
import {maxReportSize,measurements,readQAReport} from '../src/qa.ts'

async function bounded(file:string,limit:number){
 const info=await lstat(file)
 if(!info.isFile()||info.size>limit)throw Error('Expected a regular file within the size limit.')
 return readFile(file,'utf8')
}

// No archive path or filename is ever taken from the report. The operator
// supplies the directory and each bundle is checked against its own take ID.
export async function verifyDelivery(path:string,folder:string,acceptedOnly=false){
 const report=await readQAReport(await bounded(path,maxReportSize))
 const allowed=new Set(report.eligibleIds)
 const expected=new Map(report.rows.filter(r=>!acceptedOnly||allowed.has(r.id)).map(r=>[r.id,r]))
 const entries=(await readdir(folder,{withFileTypes:true})).filter(e=>e.name.endsWith('.kinetic.json'))
 const seen=new Set<string>(),matched:string[]=[],changed:string[]=[],extra:string[]=[],duplicate:string[]=[]
 let unreadable=0
 for(const file of entries){
  try{
   if(!file.isFile())throw Error()
   const take=await unpack(await bounded(resolve(folder,file.name),32*1024*1024))
   if(seen.has(take.id)){duplicate.push(take.id);continue}
   seen.add(take.id)
   const row=expected.get(take.id)
   if(!row){extra.push(take.id);continue}
   const {evidenceSha256,integrity,...fields}=row
   const actual=measurements(take)
   if(await evidenceDigest(take)!==evidenceSha256||JSON.stringify(actual)!==JSON.stringify(fields))
    changed.push(take.id)
   else matched.push(take.id)
  }catch{unreadable++}
 }
 const missing=[...expected.keys()].filter(id=>!seen.has(id))
 return {version:'kinetic.qa-check.v1',scope:acceptedOnly?'accepted':'all',reportSha256:report.sha256,
  ok:expected.size>0&&matched.length===expected.size&&!unreadable&&!duplicate.length&&!extra.length,
  expected:expected.size,examined:entries.length,matched:matched.length,unreadable,
  missing:missing.sort(),changed:changed.sort(),extra:extra.sort(),duplicate:duplicate.sort()}
}
async function main(){
 const {positionals,values}=parseArgs({allowPositionals:true,options:{accepted:{type:'boolean'},help:{type:'boolean'}}})
 const usage='Usage: npm run verify:qa -- report.qa.json evidence-folder [--accepted]'
 if(values.help){console.log(usage);return}
 if(positionals.length!==2)throw Error(usage)
 const result=await verifyDelivery(positionals[0],positionals[1],values.accepted)
 console.log(JSON.stringify(result,null,2))
 if(!result.ok)process.exitCode=1
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 main().catch(()=>{console.error('Cannot verify this QA report or evidence directory. Run with --help to check the arguments.');process.exitCode=2})
}
