// The reviewer copy of this launcher uses only Node built-ins.
import {createHash} from 'node:crypto'
import {readFileSync,existsSync,lstatSync,readdirSync} from 'node:fs'
import {execFileSync,spawnSync} from 'node:child_process'
import {get} from 'node:http'
import {dirname,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

export function supported(version){
 const [major,minor]=version.split('.').map(Number)
 return major>22||major===22&&minor>=13
}
export function manifestCheck(folder){
 const manifest=JSON.parse(readFileSync(resolve(folder,'files.json'),'utf8'))
 const files=Object.keys(manifest)
 for(const name of ['launch.mjs','station.cjs','dist/index.html','scripts/robotics/read.mjs','scripts/robotics/align.py']){
  if(!Object.hasOwn(manifest,name))throw Error('Incomplete review package. Extract a fresh copy.')
 }
 for(const name of files){
  if(!/^[a-zA-Z0-9_. /-]+$/.test(name)||name.startsWith('/')||name.split('/').includes('..'))throw Error('Invalid package manifest.')
  const path=resolve(folder,name)
  if(!existsSync(path)||!lstatSync(path).isFile()||createHash('sha256').update(readFileSync(path)).digest('hex')!==manifest[name])
   throw Error('Changed or missing review file. Extract a fresh copy before starting.')
 }
 return files.length
}
// A response from a different application is never opened. No redirects,
// credentials or user inputs are sent during a local status check.
export function stationState(port,edition){
 return new Promise(resolve=>{
  let finished=false
  function done(value){
   if(finished)return
   finished=true;clearTimeout(timer);resolve(value);req.destroy()
  }
  const timer=setTimeout(()=>done('busy'),1800)
  const req=get({host:'127.0.0.1',port,path:'/api/status',agent:false},res=>{
   if(res.statusCode!==200||!res.headers['content-type']?.includes('application/json'))return done('busy')
   let body=''
   res.on('data',chunk=>{body+=chunk;if(body.length>2048)done('busy')})
   res.on('error',()=>done('busy'))
   res.on('end',()=>{
    try{
     const s=JSON.parse(body)
     done(s.station==='kinetic-v1'&&s.edition===edition&&typeof s.configured==='boolean'&&
       Number.isFinite(s.usage)&&Number.isFinite(s.budget)&&(edition!=='review'||!s.configured)?'running':'busy')
    }catch{done('busy')}
   })
  })
  req.on('error',error=>done(error.code==='ECONNREFUSED'?'available':'busy'))
 })
}
function npm(args){
 const result=spawnSync('npm',args,{stdio:'inherit'})
 if(result.status!==0)throw Error('Could not run npm '+args[0]+'. Check the installation and the error above.')
}
export async function verifyServed(port,folder,full=false){
 const files=full?readdirSync(folder,{recursive:true,withFileTypes:true})
  .filter(f=>f.isFile()).map(f=>resolve(f.parentPath,f.name).slice(resolve(folder).length+1).replaceAll('\\','/')):['index.html']
 for(const name of files){
  const bytes=readFileSync(resolve(folder,name))
  const r=await fetch('http://127.0.0.1:'+port+'/'+name,{redirect:'error',signal:AbortSignal.timeout(3000)})
  if(!r.ok||!r.body)throw Error('Could not read the running station. Check its terminal.')
  let offset=0
  for await(const chunk of r.body){
   if(!bytes.subarray(offset,offset+chunk.length).equals(chunk))throw Error('A different Kinetic build is using this port. Close its terminal and restart the intended copy.')
   offset+=chunk.length
  }
  if(offset!==bytes.length)throw Error('Incomplete station response. Restart the running copy.')
 }
 return files.length
}
async function main(){
 if(!supported(process.versions.node))throw Error('Install Node.js 22.13 or newer.')
 const here=dirname(fileURLToPath(import.meta.url))
 const source=existsSync(resolve(here,'package-review.mjs'))&&!existsSync(resolve(here,'files.json'))
 if(process.argv.includes('--source')!==source)throw Error('Run the launcher from the matching Kinetic package.')
 const check=process.argv.includes('--check')
 const open=process.argv.includes('--open')&&process.platform==='darwin'
 process.chdir(source?resolve(here,'..'):here)
 if(!source)console.log('Verified '+manifestCheck('.')+' review files against the bundled checksums.')
 const edition=source?'station':'review',port=source?4173:4174
 const url='http://127.0.0.1:'+port+'/'
 const state=await stationState(port,edition)
 if(state==='busy')throw Error('Port '+port+' is occupied or did not return a matching Kinetic status. No other app was opened or stopped.')
 if(state==='running'&&existsSync('dist/index.html')){
  const n=await verifyServed(port,'dist',check)
  if(check)console.log('Verified '+n+' served files against this build.')
 }
 if(check){
  const result=spawnSync('python3',['--version'],{encoding:'utf8',timeout:2500})
  const version=/^Python (\d+)\.(\d+)/.exec(result.stdout||'')
  const python=version&&(+version[1]>3||+version[1]===3&&+version[2]>=10)
  console.log('Node '+process.versions.node+' · '+edition+' port '+port+' '+state)
  console.log('Optional Recorder CSV support · '+(python?'Python found':'needs Python 3.10+ as python3'))
  console.log('No devices or external services tested.')
  return
 }
 if(state==='running'){
  console.log('Kinetic is already running at '+url)
  if(open)execFileSync('/usr/bin/open',[url])
  return
 }
 process.env.PORT=String(port)
 console.log('Keep this window open while using Kinetic. Press Control-C to stop.')
 if(source){
  if(!['tsx','vite','typescript','fflate','ws','zod','react','esbuild'].every(n=>existsSync('node_modules/'+n+'/package.json')))
   npm(['ci','--no-audit','--no-fund'])
  npm(['run','build'])
  npm(['start',...(open?['--','--open']:[])])
 }else await import('./station.cjs')
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 main().catch(error=>{console.error(error.message);process.exitCode=1})
}
