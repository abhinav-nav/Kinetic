import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {writeFixture} from './relayout.ts'
import {fieldData,importFolder} from '../../src/field.ts'
import {attach} from '../../src/mining.ts'
import {fromField,decide} from '../../src/desk.ts'
import {makeFlag} from '../../src/labelFlags.ts'
import {cameraReport} from '../../src/cameraHistory.ts'
import {exportSplit,plan} from '../../src/training.ts'
import {forecastJSON,forecastReport,prepareForecast} from '../../src/forecastReport.ts'
import {compareGrips} from '../../src/gripMatch.ts'
import {wristEvidence,wristImpact,wristReport} from '../../src/wristStudy.ts'
import {evaluate,fitForecast} from '../../src/commandForecast.ts'

// Temporary test cases only. No decisions in the product or distributed archives.
for(const [key,episode] of [['so101',27],['ur5',16]] as const){
 const raw=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(raw.toString('utf8')),key)
 await attach(d,new Uint8Array(raw).buffer,key)
 const data=decide(fromField(d,episode),'keep',true)
 const shape={pending:false,trim:true,semantic:true,windows:{history:8,horizon:64}}
 const bytes=exportSplit(data,shape)
 writeFileSync(join(process.argv[2],key+'-cameras.json'),JSON.stringify(await cameraReport(data,shape,false)))
 writeFileSync(join(process.argv[2],key+'-fixture.zip'),bytes)
 // Independently refit these cases in Python, including off-default
 // history, trimming and a fully reviewed one-group holdout.
 let tested=data
 for(const episode of key==='ur5'?[14,18]:[4])tested=decide({...tested,episode},'keep',true)
 const options={semantic:true,trim:true,pending:false,windows:{history:key==='ur5'?1:8,horizon:key==='ur5'?8:64}}
 const prepared=await prepareForecast(tested,options,false)
 const report=forecastReport(prepared,evaluate(prepared.input))
 writeFileSync(join(process.argv[2],key+'-scored.zip'),exportSplit(tested,options))
 writeFileSync(join(process.argv[2],key+'-scored.json'),forecastJSON(report))
 writeFileSync(join(process.argv[2],key+'-grip-match.json'),JSON.stringify((await compareGrips(tested,options,false)).report))
 if(key==='ur5'){
  const project=fromField(d)
  const draft={semantic:true,trim:false,pending:true,windows:{history:2,horizon:16}}
  writeFileSync(join(process.argv[2],'ur5-grip-draft.json'),JSON.stringify((await compareGrips(project,draft,false)).report))
  const impact=wristImpact(wristEvidence(project,plan(project,draft)),.95)
  const tables=await prepareForecast(project,draft,false)
  const {baseline,comparison}=fitForecast(tables.input,impact.exclude)
  const study=wristReport(forecastReport(tables,baseline),impact,comparison)
  writeFileSync(join(process.argv[2],'wrist.json'),JSON.stringify(study))
  let selected=fromField(d)
  for(const episode of [14,18,35,46])selected=decide({...selected,episode},'keep',true)
  const paired=await prepareForecast(selected,options,false)
  const omit=wristImpact(wristEvidence(selected,plan(selected,options)),.95)
  const fits=fitForecast(paired.input,omit.exclude)
  writeFileSync(join(process.argv[2],'paired-wrist.zip'),exportSplit(selected,options))
  writeFileSync(join(process.argv[2],'paired-wrist.json'),JSON.stringify(wristReport(forecastReport(paired,fits.baseline),omit,fits.comparison)))
  const pin=makeFlag(d.field,15,{reason:'wording',frame:337,camera:1,comment:'Offline reader test',suggestion:''})
  const changed=decide({...data,episode:15},'flag',false,'all',true,pin)
  writeFileSync(join(process.argv[2],'prior-fixture.zip'),exportSplit(changed,{pending:false,trim:false,semantic:true,windows:{history:2,horizon:16}}))
 }
}

const folder=join(process.argv[2],'prepared')
writeFixture(folder,'ur5',[15,16],'local').attach()
const files=readdirSync(folder).map(name=>new File([new Uint8Array(readFileSync(join(folder,name)))],name))
const data=fromField(await importFolder(files))
const selected={pending:true,trim:false,semantic:true,windows:{history:2,horizon:8}}
const local=exportSplit(data,selected)
writeFileSync(join(process.argv[2],'local-cameras.json'),JSON.stringify(await cameraReport(data,selected,false)))
writeFileSync(join(process.argv[2],'local-fixture.zip'),local)
