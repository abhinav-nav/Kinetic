// Keep split and LeRobot metadata with its dataset. A loose JSON file may
// itself be an exported project, even after the owner has renamed it.
export function projectSelection(files:File[]){
 const split=files.some(f=>/^manifest\.json$/i.test(f.name))
 const projects:File[]=[],data:File[]=[]
 for(const f of files){
  const project=/\.kproject$|^project(?: \(\d+\))?\.json$/i.test(f.name)||
   (!f.webkitRelativePath&&/\.json$/i.test(f.name)&&!/^manifest\.json$/i.test(f.name)&&!(split&&/^review\.json$/i.test(f.name)))
  if(project)projects.push(f)
  else data.push(f)
 }
 return {projects,data,mixed:projects.length>0&&files.length>1}
}

const retry='Could not read the entire drop. Choose the dataset with Folder or select the files again.'
export async function droppedFiles(transfer:DataTransfer):Promise<File[]>{
 // The browser only exposes drag items during the synchronous drop event.
 const loose=Array.from(transfer.files)
 const roots=Array.from(transfer.items).filter(item=>item.kind==='file').map(item=>item.webkitGetAsEntry?.())
 if(!roots.some(entry=>entry?.isDirectory)){
  if(!loose.length||roots.length>loose.length)throw Error(retry)
  return loose
 }
 const files:File[]=[],seen=new Set<string>()
 async function visit(entry:FileSystemEntry|null|undefined,parent=''){
  if(!entry||!entry.name||entry.name==='.'||entry.name==='..'||entry.name.includes('/'))throw Error(retry)
  const path=parent+entry.name
  if(seen.has(path))throw Error('Two dropped items have the same path. Select one dataset folder at a time.')
  seen.add(path)
  if(seen.size>4096)throw Error('For more than 4,096 dropped items, use the Folder button to select your dataset.')
  if(entry.isDirectory){
   const reader=(entry as FileSystemDirectoryEntry).createReader()
   // Chromium returns a directory in batches. An empty batch marks the end.
   while(true){
    const batch=await new Promise<FileSystemEntry[]>((resolve,reject)=>reader.readEntries(resolve,reject))
    if(!batch.length)break
    for(const child of batch)await visit(child,path+'/')
   }
  }else if(entry.isFile){
   const file=await new Promise<File>((resolve,reject)=>(entry as FileSystemFileEntry).file(resolve,reject))
   // Keep the native file handle and the same relative path as the folder
   // picker, so reconnect, LeRobot filtering and backups agree.
   if(parent)Object.defineProperty(file,'webkitRelativePath',{value:path})
   files.push(file)
  }else throw Error(retry)
 }
 try{
  for(const root of roots)await visit(root)
 }catch(e){
  if(e instanceof DOMException||e instanceof TypeError)throw Error(retry)
  throw e
 }
 if(!files.length)throw Error('The dropped folder is empty. Choose a folder containing your dataset.')
 return files
}
