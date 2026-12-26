import run from './mined.json'
import type {Label} from './semantic.ts'
import type {Key,FieldResult} from './field.ts'
import {digest} from './fileDigest.ts'
export {digest}
export async function attach(d:FieldResult,bytes:ArrayBuffer,key:Key){
 const source=run.sources.find(s=>s.key===key)
 const p=d.field.pack
 if(!source||source.revision!==p.revision||source.repo!==p.repo||await digest(bytes)!==source.sha256)throw Error('The semantic run does not match the dataset.')
 const labels=run.labels[key] as unknown as Label[]
 if(labels.length!==p.episodes.length||labels.some((x,i)=>x.episode!==p.episodes[i].id))throw Error('Labels out of order.')
 d.field.pinnedSha256=source.sha256
 d.field.annotations={run:run.id,labels,models:run.models.map(m=>m.model)}
}
