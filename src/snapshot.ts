import {cameraRoles,robotChannels} from './recordingLayout.ts'

import {fitsProject,type Cut} from './recordingBatches.ts'

export type View={key:string,role:string,files:number,bytes:number,missing?:number,first?:File,clips:File[]}
export type Snapshot={
 folder:string,robot:string,format:'v2.1'|'v3.0',episodes:number,frames:number,fps:number,
 actions:string[],states:string[],views:View[],tables:number,issues:string[],cuts?:Cut[],batch?:{ids:number[],tables?:Set<string>}
}
export const hasSnapshot=(files:File[])=>files.some(f=>/^[^/]+\/meta\/info\.json$/.test(f.webkitRelativePath))
const positive=(n:unknown,max:number):n is number=>typeof n==='number'&&Number.isInteger(n)&&n>0&&n<=max

// The browser inspects the folder structure. Only the offline converter reads Parquet.
// Count v3 shards as files on disk, never as verified episodes or camera coverage.
export async function inventory(files:File[]):Promise<Snapshot>{
 const tree=new Map<string,File>()
 let folder=''
 for(const f of files){
  const [root,...parts]=f.webkitRelativePath.split('/')
  const path=parts.join('/')
  if(!root||folder&&root!==folder||!path||parts.some(p=>!p||p==='..'||p==='.')||tree.has(path))
   throw Error('Select one snapshot root with unique file paths.')
  folder=root
  tree.set(path,f)
 }
 const info=tree.get('meta/info.json')
 if(!info?.size||info.size>2*1024**2)throw Error('Select the dataset root with a readable meta/info.json up to 2 MiB.')
 const raw=JSON.parse(await info.text())
 const {codebase_version:format,robot_type:robot,total_episodes:episodes,total_frames:frames,fps,features}=raw??{}
 if(format!=='v2.1'&&format!=='v3.0')throw Error('Use a LeRobot v2.1 or v3.0 snapshot with MP4 cameras.')
 if(typeof robot!=='string'||!robot.trim()||!positive(episodes,10000)||!positive(frames,5000000)||frames<episodes||!Number.isFinite(fps)||fps<1||fps>120)
  throw Error('Check robot_type and sample counts. Use up to 10,000 episodes and 5,000,000 rows at 1–120 Hz.')
 function channels(key:string):string[]{
  const {shape,names}=features?.[key]??{}
  if(!Array.isArray(shape)||shape.length!==1||!positive(shape[0],64))throw Error('Expected 1–64 channels for '+key+'.')
  if(!Array.isArray(names))return Array.from({length:shape[0]},(_,i)=>key+'.'+i)
  if(names.length!==shape[0]||names.some(s=>typeof s!=='string'||!s.trim()||s.length>180))
   throw Error('Check channel names and width for '+key+'.')
  return names
 }
 const actions=channels('action'),states=channels('observation.state')
 const keys=Object.keys(features).filter(k=>features[k]?.dtype==='video')
 if(!keys.length||keys.length>6||keys.some(k=>!/^[\w-]+(?:\.[\w-]+)*$/.test(k)||k.length>180))
  throw Error('Expected one to six named camera channels in meta/info.json.')
 const roles=keys.map(k=>k.split('.').at(-1)!)
 if(new Set(roles.map(r=>r.toLowerCase())).size!==roles.length)throw Error('Each camera needs a unique final name.')
 const paths=Array.from(tree.keys()).filter(path=>tree.get(path)!.size>0).sort()
 const tables=paths.filter(p=>/^data\/[^/]+\/[^/]+\.parquet$/.test(p)).length
 const issues:string[]=[]
 if(!tables)issues.push('Restore the telemetry Parquet files under data/.')
 let cuts:Cut[]|undefined
 const chunk=raw.chunks_size??1000
 if(format==='v2.1'){
  const index=tree.get('meta/episodes.jsonl')
  if(!index?.size||index.size>8*1024**2||!positive(chunk,2147483647))issues.push('Check meta/episodes.jsonl and chunks_size.')
  else{
   const items=(await index.text()).split(/\r?\n/).filter(s=>s.trim()).map(line=>JSON.parse(line))
   const indices=items.map(e=>e?.episode_index)
   if(items.length!==episodes||new Set(indices).size!==episodes||indices.some(n=>!Number.isInteger(n)||n<0||n>2147483647)
     ||items.some(e=>!positive(e?.length,frames))||items.reduce((sum,e)=>sum+e.length,0)!==frames)
    issues.push('Episode IDs or sample counts disagree with the index.')
   else cuts=items.map(e=>{
    const id=e.episode_index
    const shard='chunk-'+String(Math.floor(id/chunk)).padStart(3,'0')
    const stem='episode_'+String(id).padStart(6,'0')
    return {id,rows:e.length,table:'data/'+shard+'/'+stem+'.parquet',
     videos:keys.map(key=>'videos/'+shard+'/'+key+'/'+stem+'.mp4')}
   }).sort((a,b)=>a.id-b.id)
  }
 }else if(!paths.some(p=>/^meta\/episodes\/[^/]+\/[^/]+\.parquet$/.test(p)))issues.push('Restore the episode index under meta/episodes/.')
 const views=keys.map((key,i):View=>{
  let clips:File[]
  if(cuts){
   const expected=cuts.map(c=>c.videos[i])
   clips=expected.map(p=>tree.get(p)).filter((f):f is File=>!!f?.size)
  }else{
   clips=paths.filter(path=>{
    const [dir,a,b,c,...extra]=path.split('/')
    if(dir!=='videos'||!c||extra.length)return false
    return format==='v2.1'?b===key&&/^chunk-\d{3,}$/.test(a)&&/^episode_\d{6,}\.mp4$/.test(c):
      a===key&&/^chunk-\d{3,}$/.test(b)&&/^file-\d{3,}\.mp4$/.test(c)
   }).map(path=>tree.get(path)!)
  }
  return {key,role:roles[i],clips,files:clips.length,first:clips[0],bytes:clips.reduce((sum,f)=>sum+f.size,0),missing:cuts?cuts.length-clips.length:undefined}
 })
 return {folder,format,robot,episodes,frames,fps,actions,states,views,tables,issues,cuts}
}

export function cameraPlan(source:Snapshot,chosen:string[]){
 const views=source.views.filter(v=>chosen.includes(v.role))
 const missing=views.filter(v=>!v.files||v.missing).map(v=>v.role)
 const issue=source.issues.join(' ')||(!fitsProject(source)?source.batch?'This recording alone exceeds 500 episodes or 25,000 rows. Choose another batch.':'Choose a batch with up to 500 episodes and 25,000 rows.':
  !views.length?'Select at least one camera.':
  missing.length?'Restore missing files or deselect '+missing.join(', ')+'.':'')
 let calibrated=false
 try{
  robotChannels(source)
  cameraRoles({...source,cameras:views.map(v=>v.role)})
  calibrated=source.fps===30
 }catch{/* Motion review stays available for other setups. */}
 return {issue,calibrated,clips:source.episodes*views.length,views}
}

// Only allow plain tokens. Filenames, tasks and arbitrary metadata never become shell fragments.
export function commands(source:Snapshot,chosen:string[],repo:string,revision:string,license:string,local=false){
 const {views,issue}=cameraPlan(source,chosen)
 const input=/^[a-zA-Z0-9_-][\w.-]{0,179}$/.test(source.folder)?'./'+source.folder:'./snapshot'
 const ids=source.batch?.ids
 if(ids&&ids.some(id=>!Number.isInteger(id)||id<0||id>2147483647))throw Error('Invalid episode ID.')
 const flags=views.map(v=>{
  if(!/^[\w-]+$/.test(v.role))throw Error('Invalid camera name.')
  return ' --camera='+v.role
 }).join('')+(ids&&fitsProject(source)?' --episodes='+ids.join(','):'')
 const inspect='python3 field.py '+input+' --inspect'+flags
 const valid=/^[\w.-]+\/[\w.-]+$/.test(repo)&&repo.split('/').every(p=>p!=='.'&&p!=='..')&&
  /^[a-f0-9]{40}$/.test(revision)&&/^[\w][\w.+-]{0,99}$/.test(license)
 const prepare=local&&!issue?'python3 field.py '+input+' ./prepared --local'+flags:valid&&!issue?'python3 field.py '+input+' ./prepared'+flags+' --repo='+repo+' --revision='+revision+
  ' --license='+license+' --slug arm --name='+repo.split('/')[1]:''
 return {inspect,prepare,input,catalog:'python3 field.py '+input+' ./kinetic-index.json --catalog'}
}
