import {readdirSync,readFileSync,writeFileSync,lstatSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {verifyLocalSourceSync} from '../../src/localSource.ts'
import {fieldData} from '../../src/field.ts'
import {planMining} from '../../src/evidence.ts'
import {importLabels} from '../../src/sidecar.ts'
import {hash,pool,type Gateway} from './gateway.ts'
import {boundary,see,pickJobs,tableImages} from './evidence.ts'
import {annotate} from './annotate.ts'
import {canUse} from '../../src/semantic.ts'

function read(dir:string,name:string,limit:number){
 const stat=lstatSync(join(dir,name),{throwIfNoEntry:false})
 if(!stat?.isFile()||stat.size>limit*1024*1024)throw Error('Missing or oversized field file. Select the complete prepared folder.')
 return readFileSync(join(dir,name))
}
// The same checks run for offline inspection, cached mining and live requests.
export function prepareFolder(dir:string){
 const manifests=readdirSync(dir).filter(n=>/^field-[a-z0-9-]+\.json$/.test(n))
 if(manifests.length!==1)throw Error('Choose the folder with one field manifest and its camera views.')
 const bytes=read(dir,manifests[0],15)
 const data=fieldData(JSON.parse(bytes.toString('utf8')))
 verifyLocalSourceSync(data.field.pack,hash)
 const {layout,pairs,summary}=planMining(data)
 const {p,ur,events,wrist}=layout
 const jobs=pickJobs(p,events,wrist,ur?'ur5':'so101')
 for(const ep of p.episodes)for(const c of ep.cameras){
  if(hash(read(dir,c.file,64))!==c.sha256)throw Error('Mismatched camera file for episode '+ep.id)
 }
 return {bytes,data,layout,pairs,jobs,summary}
}
export async function checkFolder(dir:string){
 const {bytes,data,summary}=prepareFolder(dir)
 if(existsSync(join(dir,'kinetic-labels.json'))){
  const file=new File([new Uint8Array(read(dir,'kinetic-labels.json',5))],'kinetic-labels.json')
  await importLabels(data,new Uint8Array(bytes).buffer,file)
 }
 const labels=data.field.annotations?.labels
 return {...summary,savedLabels:labels?.length??0,eligibleForReview:labels?.filter(canUse).length??0}
}

export async function folder(client:Gateway,dir:string){
 const out=join(dir,'kinetic-labels.json')
 if(existsSync(out))throw Error('A previous kinetic-labels.json exists. Archive it before running again.')
 const {bytes,data,layout,pairs,jobs}=prepareFolder(dir)
 const {p,external}=layout
 console.log('Processing',jobs.length,'wrist crops and',pairs.length,'tabletop comparisons.')
 const picks=await pool(jobs,async pick=>({...pick,target:await see(client,pick,dir)}))
 const windows=await pool(pairs,async w=>{
  const images=tableImages(p,external,w,dir)
  return {...w,scene:await boundary(client,{...w,images})}
 })
 const {labels}=await annotate(client,p,picks,windows,false)
 const models=[...new Set([...client.receipts.values()].map(r=>r.model))]
 const payload={version:'kinetic.folder.v1',source:hash(bytes),models,labels}
 const text=JSON.stringify({run:hash(JSON.stringify(payload)),...payload})
 // Check the generated result with the same parser that guards the station.
 await importLabels(data,new Uint8Array(bytes).buffer,new File([text],'kinetic-labels.json'))
 writeFileSync(out,text,{flag:'wx',mode:0o600})
 console.log('Saved kinetic-labels.json.',labels.filter(canUse).length,'proposals available for review.')
}
