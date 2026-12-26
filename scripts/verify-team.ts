import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat,open,readFile,readdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {checkRelease,maxManifestBytes,maxTeamEvidenceBytes} from '../src/checkRelease.ts'

async function bounded(path:string,limit:number){
  const meta=await lstat(path)
  if(!meta.isFile()||meta.size>limit)throw Error('Expected a regular file within size limits.')
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const current=await file.stat()
    if(!current.isFile()||current.size!==meta.size||current.ino!==meta.ino||current.dev!==meta.dev)throw Error()
    const bytes=Buffer.alloc(current.size)
    let offset=0
    while(offset<bytes.length){
      const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset)
      if(!bytesRead)throw Error('Incomplete file.')
      offset+=bytesRead
    }
    const after=await file.stat()
    if(after.size!==current.size||after.mtimeMs!==current.mtimeMs)throw Error('File changed while reading.')
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  }finally{await file.close()}
}

// The manifest never supplies paths. Inspect exactly the immediate .kinetic.json
// children of the selected directory. No filenames enter the printed report.
export async function verifyTeam(path:string,folder:string){
  if(!path.endsWith('.json')||!(await lstat(folder)).isDirectory())throw Error('Expected a JSON manifest and a directory.')
  const raw=await bounded(path,maxManifestBytes)
  const files=(await readdir(folder)).filter(name=>/\.kinetic\.json$/i.test(name)&&resolve(folder,name)!==resolve(path)).sort()
  const readers=files.map(name=>()=>bounded(resolve(folder,name),maxTeamEvidenceBytes))
  const simulations=new Set<string>()
  for(const name of ['clean','bump','detour']){
    const bytes=await readFile(new URL('../src/clips/'+name+'.mp4',import.meta.url))
    simulations.add(createHash('sha256').update(bytes).digest('hex'))
  }
  return checkRelease(raw,readers,simulations)
}

async function main(){
  const args=process.argv.slice(2)
  const usage='Usage: npm run verify:team -- release.json evidence-folder'
  if(args.length===1&&args[0]==='--help'){console.log(usage);return}
  if(args.length!==2)throw Error(usage)
  const result=await verifyTeam(args[0],args[1])
  console.log(JSON.stringify(result,null,2))
  if(!result.ok)process.exitCode=1
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  main().catch(()=>{
    console.error('Cannot verify this Team manifest or directory. Check release integrity, policy version, local demo assets and access permissions.')
    process.exitCode=2
  })
}
