import {zipSync,strToU8} from 'fflate'
import {loadField,importFolder,sourceURL} from './field.ts'
import {fromField} from './desk.ts'

// Deliver a small, unlabelled input through exactly the same validator as a
// selected folder. Keep full episodes and both cameras across the recording cut.
export async function recoveryFolder(download:boolean){
 const {field:{pack}}=await loadField('ur5')
 const episodes=pack.episodes.filter(e=>e.id===15||e.id===16)
 if(episodes.length!==2||!episodes[0].source||episodes[0].source!==episodes[1].source)throw Error('This recording pair is unavailable.')
 const [header,...lines]=pack.csv.trimEnd().split(/\r?\n/)
 const csv=[header,...lines.filter(line=>/^(15|16),/.test(line))].join('\n')+'\n'
 const excerpt={...pack,name:'UR5 · Recording cut',frames:episodes.reduce((total,ep)=>total+ep.frames,0),episodes,csv}
 const manifest=new File([JSON.stringify(excerpt)],'field-ur5-cut.json',{type:'application/json'})
 const clips=await Promise.all(episodes.flatMap(ep=>ep.cameras).map(async camera=>{
  const res=await fetch('/assets/'+camera.file)
  if(!res.ok)throw Error('Could not load this camera. Retry or open your own folder.')
  return new File([await res.blob()],camera.file,{type:'video/mp4'})
 }))
 const files=[manifest,...clips]
 const checked=await importFolder(files)
 if(!download)return fromField(checked,16)
 const entries:Record<string,Uint8Array>={}
 for(const file of files)entries[file.name]=new Uint8Array(await file.arrayBuffer())
 entries['README.txt']=strToU8([
  'Kinetic • UR5 recording cut • episodes 15 and 16',
  'Adapted from '+pack.repo+' at '+sourceURL(pack),
  'CC BY 4.0 • https://creativecommons.org/licenses/by/4.0/',
  'Kinetic flattened robot samples, resized the camera clips and selected this pair.',
  'Extract this ZIP. Choose Open LeRobot folder in Kinetic and select the extracted directory.',
  'Choose Inspect evidence to compare the cut and use saved Sarvam predictions.',
  'To keep generated labels in the folder, add the downloaded kinetic-labels.json beside the manifest.'
 ].join('\n')+'\n')
 const bytes=zipSync(entries,{level:0,mtime:new Date(2020,0,1)})
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/zip'}))
 link.download='kinetic-ur5-recording-cut.zip'
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
