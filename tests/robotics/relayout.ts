import {copyFileSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import type {Key,Pack} from '../../src/field.ts'
import type {Label} from '../../src/semantic.ts'
import saved from '../../src/mined.json'
import {hash} from '../../scripts/semantic/gateway.ts'

// Reindex the same real data without changing samples, camera bytes or model scores.
export const sparseId=(i:number)=>1001+3*i
export function reordered(key:Key,subset?:number[]){
 const p:Pack=JSON.parse(readFileSync('public/assets/field-'+key+'.json','utf8'))
 const labels=structuredClone(saved.labels[key]) as unknown as Label[]
 const keep=(i:number)=>!subset||subset.includes(i)
 const filtered=labels.filter(l=>keep(l.episode))
 for(const l of filtered){
  l.episode=sparseId(l.episode)
  l.related=l.related.filter(r=>keep(r.episode)).map(r=>({...r,episode:sparseId(r.episode)}))
  if(l.window){
   l.window.first=sparseId(l.window.first)
   l.window.last=sparseId(l.window.last)
  }
 }
 p.episodes=p.episodes.filter(c=>keep(c.id))
 p.frames=p.episodes.reduce((n,e)=>n+e.frames,0)
 for(const clip of p.episodes){clip.id=sparseId(clip.id);clip.cameras.reverse()}
 p.cameras.reverse()
 const actions=p.actions.map((_,i)=>p.actions.length-1-i)
 const states=p.states.map((_,i)=>(i+2)%p.states.length)
 const [header,...rows]=p.csv.trimEnd().split('\n')
 p.csv=[header,...rows.filter(line=>keep(+line.split(',',1)[0])).map(line=>{
  const [episode,frame,time,task,...values]=line.split(',')
  return [sparseId(+episode),frame,time,task,...actions.map(i=>values[i]),...states.map(i=>values[p.actions.length+i])].join(',')
 })].join('\n')+'\n'
 p.actions=actions.map(i=>p.actions[i])
 p.states=states.map(i=>p.states[i])
 return {p,labels:filtered}
}

// Independent implementation of the compact wire format for cross-runtime tests.
// Only the source file inventory is a test fixture. The prepared camera bytes,
// numeric series, episode relationships and model predictions come from disk.
export function asLocal(p:Pack){
 const rate=Buffer.alloc(8)
 rate.writeDoubleBE(p.fps)
 const videos=new Set(p.episodes.flatMap(e=>e.cameras.map(c=>c.original)))
 const inputs:NonNullable<Pack['local']>['inputs']=[['metadata',32,hash('info')],['metadata',48,hash('episodes')],['telemetry',64,hash('samples')]]
 for(const name of videos)inputs.push(['video',128,hash(name)])
 const layout=[p.format,p.robot,rate.toString('hex'),p.frames,p.actions,p.states,p.cameras,p.episodes.map(e=>
  [e.id,e.frames,e.task,e.source,e.part,e.cameras.map(c=>[c.original,c.first])])]
 const clips=p.episodes.flatMap(e=>e.cameras.map(c=>[c.file,c.sha256,c.repeats]))
 p.local={version:'kinetic.local.v1',inputs,csvSha256:hash(p.csv),layoutSha256:hash(JSON.stringify(layout)),clipsSha256:hash(JSON.stringify(clips))}
 p.repo='local'
 p.license='NOASSERTION'
 p.revision=hash(JSON.stringify([p.local.version,inputs,p.local.csvSha256,p.local.layoutSha256]))
 return p
}

export function writeFixture(dir:string,key:Key,subset?:number[],origin?:'local'){
 const {p,labels}=reordered(key,subset)
 if(origin==='local')asLocal(p)
 mkdirSync(dir,{recursive:true})
 for(const episode of p.episodes)for(const camera of episode.cameras){
  copyFileSync(join('public/assets',camera.file),join(dir,camera.file))
 }
 const manifest=JSON.stringify(p)
 writeFileSync(join(dir,'field-reindexed.json'),manifest)
 const body={version:'kinetic.folder.v1',source:hash(manifest),models:saved.models.map(m=>m.model),labels}
 return {p,labels,attach:()=>writeFileSync(join(dir,'kinetic-labels.json'),JSON.stringify({run:hash(JSON.stringify(body)),...body}))}
}
