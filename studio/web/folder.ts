import {Zip, ZipPassThrough} from 'fflate'
self.onmessage=async({data}:{data:File[]})=>{
 try{
  const parts:BlobPart[]=[]
  const zip=new Zip((error,b,final)=>{
   if(error)throw error
   parts.push(new Uint8Array(b))
   if(final)self.postMessage({zip:new Blob(parts,{type:'application/zip'})})
  })
  for(const [i,file] of data.entries()){
   const path=file.webkitRelativePath.split('/').slice(1).join('/')
   const entry=new ZipPassThrough(path)
   zip.add(entry)
   for(let at=0;at<file.size;at+=1024*1024){
    const end=at+1024*1024
    entry.push(new Uint8Array(await file.slice(at,end).arrayBuffer()),end>=file.size)
   }
   if(!file.size)entry.push(new Uint8Array(),true)
   self.postMessage({packed:i+1})
  }
  zip.end()
 }catch{self.postMessage({error:'Unable to package that folder. Select a ZIP instead.'})}
}
