import type {IncomingMessage,ServerResponse} from 'node:http'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {mkdir,mkdtemp,lstat,open,readdir,readFile,rm,statfs} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {checkInput,checkOutput,frame,maxHeader,maxInput,maxOutput,Packets,type Phase,type Transfer,type Update} from '../src/prepareWire.ts'
import {validateSource,verifyLocalSourceSync} from '../src/localSource.ts'
import type {Pack} from '../src/field.ts'

const converter=fileURLToPath(new URL('../scripts/robotics/field.py',import.meta.url))
const duration=15*60*1000
class PreparationError extends Error{}
class InputError extends PreparationError{}
const invalid=()=>new InputError('Check the snapshot index and selected files. Try the inspection command below for details.')
const large=()=>new PreparationError('Prepared files exceed 256 MiB. Choose fewer cameras or use the command below.')
const sha=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex')
type Progress=(phase:Phase,done:number,total:number)=>void

// Never load a project, .env or script from the incoming directory. Only an
// existing Python installation or an offline, cached uv environment is used.
async function convert(cwd:string,header:Transfer,signal:AbortSignal,progress:Progress){
 let result:unknown
 const env={PATH:process.env.PATH,UV_OFFLINE:'1',UV_PYTHON_DOWNLOADS:'never',UV_NO_CONFIG:'1',OPENBLAS_NUM_THREADS:'1'}
 function run(binary:string,options:string[],probe:boolean){
  signal.throwIfAborted()
  const check='import numpy, pyarrow.parquet, shutil, sys; sys.exit(0 if shutil.which("ffmpeg") and shutil.which("ffprobe") else 1)'
  const args=probe?['-c',check]:header.catalog?[converter,'input','--catalog']:
   [converter,'input','result','--local','--station',...header.cameras.map(r=>'--camera='+r)]
  if(!probe&&header.episodes)args.push('--episodes='+header.episodes.join(','))
  const child=spawn(binary,[...options,'-I','-B',...args],{cwd,env,detached:true,stdio:['ignore','pipe','ignore']})
  return new Promise<number>(resolve=>{
   const stop=()=>{
    if(child.pid){
     try{process.kill(-child.pid,'SIGKILL')}catch{child.kill('SIGKILL')}
    }
   }
   signal.addEventListener('abort',stop,{once:true})
   const timer=probe?setTimeout(stop,12000):undefined
   child.on('error',()=>{}) // Missing executable also emits close.
   const lines=createInterface({input:child.stdout})
   lines.on('line',line=>{
    if(header.catalog&&!probe){
     try{if(line.length<=maxHeader)result=JSON.parse(line)}catch{/* reject missing output below */}
     return
    }
    const match=/^(check|encode|verify) (\d{1,4}) (\d{1,4})$/.exec(line)
    if(!match||signal.aborted||probe)return
    const n=Number(match[2]),m=Number(match[3])
    if(n<=m&&m>0&&m<=4096)progress(match[1] as Phase,n,m)
   })
   child.once('close',code=>{
    if(timer)clearTimeout(timer)
    signal.removeEventListener('abort',stop)
    resolve(code??-1)
   })
  })
 }
 let python='python3',prefix:string[]=[]
 if(await run(python,prefix,true)!==0){
  python='uv'
  prefix=['run','--offline','--no-project','--python','3.12','--with','pyarrow==20.0.0','--with','numpy','python']
  if(await run(python,prefix,true)!==0)
   throw new PreparationError('The station needs Python 3.12 with NumPy and PyArrow 20, FFmpeg and ffprobe. Check your installation or use the command below.')
 }
 const code=await run(python,prefix,false)
 signal.throwIfAborted()
 if(code===3)throw large()
 if(code===4)throw new PreparationError('A selected view is missing video segments. Restore its files or deselect the camera and retry.')
 if(code!==0||header.catalog&&!result)throw invalid()
 return result
}

async function receive(root:string,input:Packets,header:Transfer,signal:AbortSignal){
 const hashes=new Map<string,string>()
 for(const file of header.files){
  signal.throwIfAborted()
  const target=join(root,file.name)
  await mkdir(dirname(target),{recursive:true,mode:0o700})
  const fd=await open(target,'wx',0o600)
  const hash=createHash('sha256')
  try{
   for await(const block of input.take(file.size)){
    signal.throwIfAborted()
    hash.update(block)
    await fd.writeFile(block)
   }
  }finally{await fd.close()}
  hashes.set(file.name,hash.digest('hex'))
 }
 await input.end()
 return hashes
}

async function verify(dir:string,header:Transfer,hashes:Map<string,string>,signal:AbortSignal){
 const files:Transfer['files']=[]
 for(const name of (await readdir(dir)).sort()){
  signal.throwIfAborted()
  const stat=await lstat(join(dir,name))
  if(!stat.isFile())throw invalid()
  files.push({name,size:stat.size})
 }
 if(files.reduce((s,f)=>s+f.size,0)>maxOutput)throw large()
 checkOutput(files)
 const p:Pack=JSON.parse(await readFile(join(dir,'field-arm.json'),'utf8'))
 validateSource(p)
 if(header.episodes&&JSON.stringify(p.episodes.map(e=>e.id))!==JSON.stringify(header.episodes))throw invalid()
 if(!p.local||p.format!==header.format||JSON.stringify(p.cameras)!==JSON.stringify(header.cameras))throw invalid()
 verifyLocalSourceSync(p,sha)
 // Match the converter's consumed-file receipt against the bytes received.
 const source=header.files.map(f=>f.name)
 const clips=p.episodes.flatMap(e=>e.cameras)
 const originals=[...new Set(clips.map(c=>c.original))]
 const sorted=[...source.filter(n=>n.startsWith('meta/')).sort((a,b)=>{
  const order=(s:string)=>s==='meta/info.json'?0:s==='meta/segment_tags.json'?2:1
  return order(a)-order(b)||(a<b?-1:a>b?1:0)
 }),...source.filter(n=>n.startsWith('data/')).sort(),...originals]
 const sizes=new Map(header.files.map(f=>[f.name,f.size]))
 if(sorted.length!==p.local.inputs.length||sorted.some((name,i)=>
   sizes.get(name)!==p.local!.inputs[i][1]||hashes.get(name)!==p.local!.inputs[i][2]))throw invalid()
 const expected=new Map(clips.map(c=>[c.file,c.sha256]))
 if(files.length!==clips.length+1||expected.size!==clips.length)throw invalid()
 for(const f of files){
  if(f.name==='field-arm.json')continue
  signal.throwIfAborted()
  if(expected.get(f.name)!==sha(await readFile(join(dir,f.name))))throw invalid()
 }
 return files
}

let active=false
export async function prepareRequest(req:IncomingMessage,res:ServerResponse){
 function fail(code:number,error:string){
  res.writeHead(code,{'Content-Type':'application/json','Connection':'close'})
  res.end(JSON.stringify({error}))
 }
 if(process.platform==='win32')return fail(422,'Use the Windows command-line converter below.')
 if(active)return fail(409,'The station is preparing another folder. Wait for it to finish and retry.')
 const bytes=Number(req.headers['content-length'])
 if(!Number.isSafeInteger(bytes)||bytes<=4||bytes>maxInput+maxHeader+4||req.headers['content-encoding'])
  return fail(413,'Choose up to 1 GiB of input files and retry.')
 active=true
 const controller=new AbortController(),signal=controller.signal
 const stop=()=>controller.abort()
 const shutdown=()=>{quitting=true;stop();res.destroy()}
 let quitting=false,root='',sent=false
 const timer=setTimeout(()=>{stop();if(!req.complete||sent)res.destroy()},duration)
 res.once('close',stop)
 req.once('aborted',stop)
 process.once('SIGTERM',shutdown)
 process.once('SIGINT',shutdown)
 try{
  if(req.destroyed||res.destroyed)throw invalid()
  const body=req.iterator({destroyOnReturn:false})
  const input=new Packets(()=>body.next())
  const {raw,length}=await input.message()
  const plan=checkInput(raw)
  if(length+plan.bytes!==bytes)throw invalid()
  const disk=await statfs(tmpdir())
  if(disk.bavail*disk.bsize<bytes+2*maxOutput)throw new PreparationError('Free some disk space for temporary copies and previews, then retry.')
  root=await mkdtemp(join(tmpdir(),'kinetic-prepare-'))
  const hashes=await receive(join(root,'input'),input,plan.header,signal)
  signal.throwIfAborted()
  res.writeHead(200,{'Content-Type':'application/octet-stream'})
  const update=(message:Update)=>{if(!res.destroyed)res.write(frame(message))}
  let stage:Phase='index'
  const progress:Progress=(phase,done,total)=>{
   stage=phase
   update({type:'progress',phase,done,total})
  }
  progress('index',0,1)
  try{
   const result=await convert(root,plan.header,signal,progress)
   if(plan.header.catalog){
    signal.throwIfAborted()
    res.end(frame({type:'catalog',value:result}))
    return
   }
  }catch(e){
   if(e instanceof InputError&&['check','encode'].includes(stage))
    throw new PreparationError('Could not align the footage. Check the selected MP4s, timestamps, frame rate and FFmpeg with libx264.')
   throw e
  }
  const dir=join(root,'result')
  const files=await verify(dir,plan.header,hashes,signal)
  signal.throwIfAborted()
  sent=true
  update({type:'result',files})
  for(const {name} of files){
   for await(const chunk of createReadStream(join(dir,name),{signal})){
    signal.throwIfAborted()
    if(!res.write(chunk))await once(res,'drain',{signal})
   }
  }
  res.end()
 }catch(e){
  if(res.destroyed||sent)res.destroy()
  else{
   const message=signal.aborted?'Preparation timed out. Try fewer cameras or the command below.':
    e instanceof PreparationError?e.message:invalid().message
   if(res.headersSent)res.end(frame({type:'failure',message}))
   else fail(422,message)
  }
 }finally{
  clearTimeout(timer)
  if(root)await rm(root,{recursive:true,force:true,maxRetries:3}).catch(()=>console.warn('Station could not remove a temporary preparation folder.'))
  active=false
  process.removeListener('SIGINT',shutdown)
  process.removeListener('SIGTERM',shutdown)
  if(quitting)process.exit(0)
 }
}
