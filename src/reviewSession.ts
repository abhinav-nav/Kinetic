import {reviewFile,restoreReview,type Dataset} from './desk.ts'

type StorageAccess=Pick<Storage,'getItem'|'setItem'|'removeItem'>

// The key and the body must both identify this installed recording and inference run.
// Customer folders and ordinary uploaded logs stay in memory regardless of filenames.
function key(data:Dataset){
 const f=data.field
 return f?.key&&!f.files&&f.annotations?'kinetic.tab-review.v1/'+f.pack.repo+'/'+f.pack.revision+'/'+f.annotations.run:undefined
}
export function readTabReview(data:Dataset,storage?:StorageAccess):Dataset{
 const id=key(data)
 if(!id)return data
 let text:string|null
 try{text=(storage??window.sessionStorage).getItem(id)}catch{return data}
 if(text===null)return data
 try{
  if(text.length>1024*1024||JSON.parse(text).semanticRun!==data.field?.annotations?.run)throw Error('Mismatched tab review')
  const restored=restoreReview(data,text)
  return {...restored,episode:data.episode,tabSave:'on'}
 }catch{
  // Storage can be unavailable in a restricted browser. Never replace an unreadable snapshot automatically.
  return {...data,tabSave:'unavailable'}
 }
}
export function saveTabReview(data:Dataset,on:boolean,storage?:StorageAccess){
 const id=key(data)
 if(!id)return false
 try{
  const slot=storage??window.sessionStorage
  if(!on){slot.removeItem(id);return true}
  const record=reviewFile(data)
  const text=JSON.stringify({...record,episodes:record.episodes.map(({issues,...rest})=>rest)})
  if(text.length>1024*1024)return false
  slot.setItem(id,text)
  return true
 }catch{return false}
}
