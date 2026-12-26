import {readdirSync,readFileSync,writeFileSync,lstatSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {fieldData} from '../../src/field.ts'
import {comparisons,profile} from '../../src/evidence.ts'
import {hash,pool,type Gateway} from './gateway.ts'
import {boundary,picture,see,type Pick} from './evidence.ts'
import {annotate} from './annotate.ts'
import {canUse} from '../../src/semantic.ts'

export async function folder(client:Gateway,dir:string){
 const out=join(dir,'kinetic-labels.json')
 if(existsSync(out))throw Error('A previous kinetic-labels.json exists. Archive it before running again.')
 const manifests=readdirSync(dir).filter(n=>/^field-[a-z0-9-]+\.json$/.test(n))
 if(manifests.length!==1)throw Error('Choose the folder with one field manifest and its camera views.')
 function read(name:string,limit:number){
  const stat=lstatSync(join(dir,name))
  if(!stat.isFile()||stat.size>limit*1024*1024)throw Error('Expected a regular, size-limited field file.')
  return readFileSync(join(dir,name))
 }
 const bytes=read(manifests[0],15)
 const {p,ur,events}=profile(fieldData(JSON.parse(bytes.toString('utf8'))))
 const pairs=ur?comparisons(p,events):[]
 // Check every file before the first remote call. fieldData restricts filenames.
 for(const ep of p.episodes)for(const c of ep.cameras){
  if(hash(read(c.file,64))!==c.sha256)throw Error('Mismatched camera file for episode '+ep.id)
 }
 const jobs:Pick[]=events.flatMap((arr,i)=>arr.map((c,j)=>({key:ur?'ur5':'so101',id:i,index:j,...c,camera:p.episodes[i].cameras.at(-1)!})))
 console.log('Processing',jobs.length,'wrist crops and',pairs.length,'tabletop comparisons.')
 const picks=await pool(jobs,async p=>({...p,target:await see(client,p,dir)}))
 const windows=await pool(pairs,async w=>{
  const images=[picture(p.episodes[w.first].cameras[0],w.left,true,dir),picture(p.episodes[w.last].cameras[0],w.right,true,dir)]
  return {...w,scene:await boundary(client,{...w,images})}
 })
 const {labels}=await annotate(client,p,picks,windows,false)
 const models=[...new Set([...client.receipts.values()].map(r=>r.model))]
 const payload={version:'kinetic.folder.v1',source:hash(bytes),models,labels}
 writeFileSync(out,JSON.stringify({run:hash(JSON.stringify(payload)),...payload}),{flag:'wx',mode:0o600})
 console.log('Saved kinetic-labels.json.',labels.filter(canUse).length,'proposals available for review.')
}
