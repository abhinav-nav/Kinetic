import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {fromField} from '../src/desk.ts'
import {fieldData,fieldStats,sourceURL} from '../src/field.ts'
import {auditTrajectory,type TrajectoryReport} from '../src/trajectoryAudit.ts'
import {exportSplit,plan} from '../src/training.ts'

const output=process.argv[2]??'.runtime/robotics'
mkdirSync(output,{recursive:true})
const save=(name:string,body:object)=>writeFileSync(join(output,name),JSON.stringify(body,null,2)+'\n')
const counts=(report:TrajectoryReport)=>({
 episodes:report.episodeCount,rows:report.frameCount,
 held:report.episodes.filter(x=>x.status==='hold').length,
 inspect:report.episodes.filter(x=>x.status==='inspect').length,
 findings:report.issues.reduce<Record<string,number>>((out,x)=>{out[x.kind]=(out[x.kind]??0)+1;return out},{})
})
const datasets:object[]=[]
for(const key of ['ur5','so101','d1v1'] as const){
 const d=fieldData(JSON.parse(readFileSync('public/assets/field-'+key+'.json','utf8')),key)
 const p=d.field.pack,data=fromField(d)
 for(const e of p.episodes)for(const c of e.cameras){
  const digest=createHash('sha256').update(readFileSync('public/assets/'+c.file)).digest('hex')
  if(c.sha256!==digest)throw Error('Camera mismatch: '+c.file)
 }
 const options={pending:true,trim:key==='so101'}
 const {items,...draft}=plan(data,options)
 const summary={source:sourceURL(p),...counts(d.report),cameraFrames:p.frames*p.cameras.length,
  ...fieldStats(d),draft:{...draft,options}}
 datasets.push(summary)
 writeFileSync(join(output,'Kinetic-'+key+'-draft.zip'),exportSplit(data,options))
}
const report=auditTrajectory(gunzipSync(readFileSync('scripts/robotics/so101-d1v1.csv.gz')).toString(),{fps:30})
const source='https://huggingface.co/datasets/lsalomme/so101-d1v1-cube-pick-place/tree/e1f5a9e312bcef6686021c386e0b5eab6c61f32c'
if(report.frameCount!==21601)throw Error('Unexpected D1 v1 source length')
const attribution={license:'CC BY 4.0',url:'https://creativecommons.org/licenses/by/4.0/',
 changes:'Selected Parquet values flattened into CSV. Camera previews resized and split into silent episode clips where available. Findings and proposed splits by Kinetic.'}
save('Kinetic-d1v1-log.json',{source,author:'Luc Salommez',...attribution,issues:report.issues})
const summary={...attribution,notes:'Advisory findings, not task labels. Drafts include pending episodes. Overlap describes a hypothetical every-fifth-episode holdout. Groups count only published source tags. Camera frames count all indexed views.',datasets}
save('Kinetic-field-results.json',summary)
console.log(JSON.stringify(datasets,null,2))
