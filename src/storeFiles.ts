import {Zip,ZipPassThrough} from 'fflate'

// STORE only, fixed time and ASCII names. Callers supply approved filenames.
// Limit working memory to one clip.
export async function storeFiles(files:File[]){
 const parts:Blob[]=[]
 let done=false
 const zip=new Zip((error,chunk,last)=>{
  if(error)throw error
  parts.push(new Blob([new Uint8Array(chunk)]))
  done=last
 })
 try{
  for(const file of files){
   const entry=new ZipPassThrough(file.name)
   entry.mtime=new Date(2000,0,1)
   entry.os=3
   entry.attrs=0o100600*65536
   zip.add(entry)
   entry.push(new Uint8Array(await file.arrayBuffer()),true)
  }
  zip.end()
  if(!done)throw Error('Could not finish the archive.')
  return new Blob(parts,{type:'application/zip'})
 }finally{if(!done)zip.terminate()}
}
