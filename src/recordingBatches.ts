import type {Snapshot} from './snapshot.ts'
import {digest} from './fileDigest.ts'

export type Cut={id:number,rows:number,videos:string[],table?:string}
export type Recording=Cut[]
export type Batch={cuts:Cut[],groups:number,rows:number}

const rel=(file:File,source:Snapshot)=>file.webkitRelativePath.slice(source.folder.length+1)
const part=(n:number)=>String(n).padStart(3,'0')
const index=(n:unknown):n is number=>typeof n==='number'&&Number.isInteger(n)&&n>=0&&n<=2147483647
export const fitsProject=(s:Snapshot)=>s.frames<=25000&&s.episodes<=500
export function indexFiles(files:File[],source:Snapshot){
 const index=files.filter(f=>/^meta\/episodes\/[^/]+\/[^/]+\.parquet$/.test(rel(f,source)))
 index.sort((a,b)=>a.webkitRelativePath<b.webkitRelativePath?-1:a.webkitRelativePath>b.webkitRelativePath?1:0)
 const info=files.find(f=>rel(f,source)==='meta/info.json')
 if(!info||!index.length||index.length>=4096||index.reduce((sum,f)=>sum+f.size,info.size)>64*1024**2)
  throw Error('Use a v3.0 index with up to 4,096 files and 64 MiB of metadata.')
 return [info,...index]
}

// An exported catalog is only a guide. Keep paths, roles and grouping in the
// actual snapshot. The converter independently checks the selection and spans.
async function fromCatalog(files:File[],source:Snapshot,raw:unknown):Promise<Cut[]>{
 const bad=()=>{throw Error('This index does not match the folder. Regenerate it from the same snapshot.')}
 if(!raw||typeof raw!=='object'||!('version' in raw)||raw.version!==1||
  !('hashes' in raw)||!Array.isArray(raw.hashes)||!('items' in raw)||!Array.isArray(raw.items)||
  raw.items.length!==source.episodes)return bad()
 const metadata=indexFiles(files,source)
 if(metadata.length!==raw.hashes.length)return bad()
 for(const [i,file] of metadata.entries())if(await digest(await file.arrayBuffer())!==raw.hashes[i])return bad()
 const cuts:Cut[]=[]
 let rows=0
 for(const item of raw.items){
  if(!Array.isArray(item)||item.length!==2+2*source.views.length||!item.every(index)||
     item[1]<1||cuts.length&&cuts[cuts.length-1].id>=item[0])return bad()
  rows+=item[1]
  cuts.push({id:item[0],rows:item[1],videos:source.views.map((v,i)=>
   'videos/'+v.key+'/chunk-'+part(item[2+i*2])+'/file-'+part(item[3+i*2])+'.mp4')})
 }
 if(rows!==source.frames)return bad()
 return cuts
}

export async function recordings(files:File[],source:Snapshot,catalog?:unknown):Promise<Recording[]>{
 const cuts=source.format==='v2.1'?source.cuts:await fromCatalog(files,source,catalog)
 if(!cuts)throw Error('Restore the episode index before selecting recordings.')
 const tags=files.find(f=>rel(f,source)==='meta/segment_tags.json')
 const names=new Map<number,string|undefined>()
 if(tags){
  const invalid=()=>{throw Error('Check the recording IDs and sources in meta/segment_tags.json.')}
  if(tags.size>2*1024**2)return invalid()
  const raw:unknown=JSON.parse(await tags.text())
  const ids=new Set(cuts.map(c=>c.id))
  if(!Array.isArray(raw)||raw.length>ids.size)return invalid()
  for(const tag of raw){
   if(!index(tag?.episode_index)||!ids.has(tag.episode_index)||names.has(tag.episode_index)||
      [tag.source,tag.part].some(t=>t!=null&&(typeof t!=='string'||!t||t.trim()!==t)))return invalid()
   names.set(tag.episode_index,tag.source??undefined)
  }
 }
 // Distinct key types keep a source called "7" separate from untagged episode 7.
 const groups=new Map<string|number,Recording>()
 for(const cut of cuts){
  const key=names.get(cut.id)??cut.id
  const group=groups.get(key)??[]
  group.push(cut)
  groups.set(key,group)
 }
 return [...groups.values()]
}

// A recording never straddles two projects. Keep an oversized one visible
// on its own page so the other complete recordings remain accessible.
export function batches(groups:Recording[],limit:number){
 const pages:Batch[]=[]
 for(const group of groups){
  const rows=group.reduce((n,c)=>n+c.rows,0)
  let last=pages.at(-1)
  if(!last||last.groups>=limit||last.cuts.length+group.length>500||last.rows+rows>25000){
   last={cuts:[],groups:0,rows:0}
   pages.push(last)
  }
  last.cuts.push(...group)
  last.groups++
  last.rows+=rows
 }
 for(const page of pages)page.cuts.sort((a,b)=>a.id-b.id)
 return pages
}

export function selectBatch(files:File[],source:Snapshot,page:Batch):Snapshot{
 const tree=new Map(files.filter(f=>f.size>0).map(f=>[rel(f,source),f]))
 const issues=[...source.issues]
 const ids=page.cuts.map(c=>c.id)
 const tables=source.format==='v2.1'?new Set(page.cuts.map(c=>c.table!)):undefined
 if(tables&&[...tables].some(path=>!tree.has(path)))issues.push('Restore the selected per-episode Parquet tables under data/.')
 const views=source.views.map((view,i)=>{
  const names=new Set(page.cuts.map(c=>c.videos[i]))
  const clips=[...names].map(name=>tree.get(name)).filter((file):file is File=>!!file)
  return {...view,clips,first:clips[0],files:clips.length,missing:names.size-clips.length,bytes:clips.reduce((n,f)=>n+f.size,0)}
 })
 return {...source,views,issues,batch:{ids,tables},tables:tables?.size??source.tables,episodes:ids.length,frames:page.rows}
}
