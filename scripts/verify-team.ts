import {createHash} from 'node:crypto'
import {constants,type Stats} from 'node:fs'
import {lstat,open,readFile,readdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {unzipSync} from 'fflate'
import {checkRelease,maxManifestBytes,maxTeamEvidenceBytes,maxTeamAuditBytes,maxTeamZipBytes,type ReleaseFile} from '../src/checkRelease.ts'
import {recheck} from '../server/recheck.ts'

function unchanged(before:Stats,after:Stats){
  if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||
    before.mtimeMs!==after.mtimeMs||before.isFile()!==after.isFile()||
    before.isDirectory()!==after.isDirectory())throw Error('Input changed during verification.')
}

async function bounded(path:string,limit:number,meta:Stats){
  if(!meta.isFile()||meta.size>limit)throw Error('Expected a regular file within size limits.')
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const current=await file.stat()
    unchanged(meta,current)
    const bytes=Buffer.alloc(current.size)
    let offset=0
    while(offset<bytes.length){
      const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset)
      if(!bytesRead)throw Error('Incomplete file.')
      offset+=bytesRead
    }
    unchanged(current,await file.stat())
    return bytes
  }finally{await file.close()}
}

const sum=(data:Uint8Array|string)=>createHash('sha256').update(data).digest('hex')
// File providers may add metadata to newly saved files during a long replay.
// On a ctime-only change, prove the bytes (or directory entries) still match
// instead of rejecting a valid download or ignoring the change.
export class ReleaseInputs {
  private records=new Map<string,{meta:Stats,hash:string}>()
  async file(path:string,limit:number){
    return decode(await this.bytes(path,limit))
  }
  async bytes(path:string,limit:number){
    const meta=await lstat(path)
    const bytes=await bounded(path,limit,meta)
    this.records.set(path,{meta,hash:sum(bytes)})
    return bytes
  }
  async directory(path:string){
    const meta=await lstat(path)
    if(!meta.isDirectory())throw Error('Expected a directory.')
    const files=(await readdir(path)).sort()
    this.records.set(path,{meta,hash:sum(JSON.stringify(files))})
    return files
  }
  async finish(){
    for(const [path,{meta,hash}] of this.records){
      const current=await lstat(path)
      unchanged(meta,current)
      if(current.ctimeMs===meta.ctimeMs)continue
      const bytes=meta.isFile()?await bounded(path,meta.size,meta):JSON.stringify((await readdir(path)).sort())
      if(sum(bytes)!==hash)throw Error('Input changed during verification.')
      unchanged(meta,await lstat(path))
    }
  }
}

// Preserve any BOM as a character. Stripping it would change the report hash.
const decode=(bytes:Uint8Array)=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
async function demoHashes(){
  const simulations=new Set<string>()
  for(const name of ['clean','bump','detour']){
    const bytes=await readFile(new URL('../src/clips/'+name+'.mp4',import.meta.url))
    simulations.add(sum(bytes))
  }
  return simulations
}

// Only accept a byte-for-byte copy of a trusted station download. The ZIP
// digest is checked before reading the directory. No extraction, inflation
// or resolution of untrusted names on the filesystem is needed.
export async function verifyTeamZip(path:string,manifestPin:string,zipPin:string){
  const hash=/^[0-9a-f]{64}$/i
  if(!hash.test(manifestPin)||!hash.test(zipPin))throw Error('Both trusted digests are required.')
  const checked=new ReleaseInputs()
  const source=resolve(path)
  const bytes=await checked.bytes(source,maxTeamZipBytes)
  if(sum(bytes)!==zipPin.toLowerCase())throw Error('ZIP does not match the station.')
  const end=bytes.length-22
  if(end<0||bytes.readUInt32LE(end)!==0x06054b50||bytes.readUInt16LE(end+20)!==0||
      bytes.readUInt32LE(end+4)!==0||bytes.readUInt16LE(end+8)>=65535||
      bytes.readUInt16LE(end+8)!==bytes.readUInt16LE(end+10)||
      bytes.readUInt32LE(end+12)+bytes.readUInt32LE(end+16)!==end)throw Error('Expected a station ZIP32.')
  let total=0
  const names=new Set<string>()
  const files=unzipSync(bytes,{filter:({name,size,originalSize,compression})=>{
    const limit=name==='release.json'?maxManifestBytes:
      /^evidence\/[a-f0-9-]{36}\.kinetic\.json$/i.test(name)?maxTeamEvidenceBytes:
      /^audits\/[a-f0-9-]{36}\.audit\.json$/i.test(name)?maxTeamAuditBytes:0
    if(!limit||compression!==0||!size||size!==originalSize||size>limit||names.has(name)||
       (total+=size)>bytes.length)throw Error('Unexpected ZIP entry.')
    names.add(name)
    return true
  }})
  if(!names.has('release.json'))throw Error('Missing manifest.')
  const members=(prefix:string):ReleaseFile[]=>[...names].filter(k=>k.startsWith(prefix)).sort()
    .map(k=>({name:k.slice(prefix.length),read:async()=>decode(files[k])}))
  const result=await checkRelease(decode(files['release.json']),members('evidence/'),await demoHashes(),
    {expectSha256:manifestPin,audits:{files:members('audits/'),recheck}})
  if(result.ok)await checked.finish()
  return {...result,zipPinned:true}
}

// Only directory entries supply paths. Full mode accounts for every immediate
// entry, while evidence-only mode keeps the historical extension filter.
export async function verifyTeam(path:string,folder:string,auditsFolder?:string,expectSha256?:string){
  if(!path.endsWith('.json')||!folder||auditsFolder==='')throw Error('Expected a JSON manifest and a directory.')
  const checked=new ReleaseInputs()
  const raw=await checked.file(resolve(path),maxManifestBytes)
  async function inventory(directory:string,limit:number){
    const root=resolve(directory)
    const files=await checked.directory(root)
    return files.filter(name=>auditsFolder!==undefined||(/\.kinetic\.json$/i.test(name)&&resolve(root,name)!==resolve(path)))
      .map(name=>({name,read:()=>checked.file(resolve(root,name),limit)}))
  }
  const readers=await inventory(folder,maxTeamEvidenceBytes)
  const audits=auditsFolder===undefined?undefined:{files:await inventory(auditsFolder,maxTeamAuditBytes),recheck}
  const result=await checkRelease(raw,readers,await demoHashes(),{expectSha256,audits})
  // Native replays can take time. Check for replacements or edits to earlier
  // files and changes to either directory before returning a passing result.
  if(result.ok)await checked.finish()
  return result
}

async function main(){
  const args=process.argv.slice(2)
  const usage='Usage: npm run --silent verify:team -- release.zip --expect-sha256 MANIFEST_HASH --zip-sha256 ZIP_HASH\nOr: npm run --silent verify:team -- release.json evidence-folder [audits-folder] [--expect-sha256 MANIFEST_HASH]'
  if(args.length===1&&args[0]==='--help'){console.log(usage);return}
  const flag=args.indexOf('--expect-sha256')
  let expectSha256:string|undefined
  if(flag!==-1){
    expectSha256=args.splice(flag,2)[1]
    if(!expectSha256||!/^[0-9a-fA-F]{64}$/.test(expectSha256))throw Error(usage)
  }
  const zipFlag=args.indexOf('--zip-sha256')
  let zipPin:string|undefined
  if(zipFlag!==-1){
    zipPin=args.splice(zipFlag,2)[1]
    if(!zipPin||!expectSha256||args.length!==1)throw Error(usage)
  }
  if((zipPin===undefined&&args.length!==2&&args.length!==3)||args.some(a=>!a||a.startsWith('--')))throw Error(usage)
  const result=zipPin&&expectSha256?await verifyTeamZip(args[0],expectSha256,zipPin):
    await verifyTeam(args[0],args[1],args[2],expectSha256)
  console.log(JSON.stringify(result,null,2))
  if(!result.ok)process.exitCode=1
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  main().catch(()=>{
    console.error('Cannot verify this Team release. Check the expected checksum, policy version, arguments, local assets and permissions.')
    process.exitCode=2
  })
}
