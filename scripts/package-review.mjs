// Build an offline distribution from an explicit allowlist. No runtime state,
// user uploads, private environment, remote calls or speech client are needed.
import {build} from 'esbuild'
import {zipSync,unzipSync} from 'fflate'
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {posix} from 'node:path'
import {execFileSync} from 'node:child_process'

// Capture only synthetic fixtures, once, before reading any local config.
// Retain the same in-memory review rules but omit identities, uploads, disk
// storage, native workers and all Sarvam clients from the portable server.
const fixtures=execFileSync(process.execPath,['--import','tsx','scripts/sample-fixtures.ts'],{
 encoding:'utf8',env:{PATH:process.env.PATH},timeout:90000,maxBuffer:4*1024*1024
})
if(JSON.parse(fixtures).length!==3)throw Error('Missing sample reports.')

const offline={
 name:'offline-review',
 setup(context){
  context.onResolve({filter:/^\.\/demoClips\.ts$/},()=>({path:'clips',namespace:'no-intake'}))
  context.onLoad({filter:/.*/,namespace:'no-intake'},()=>({contents:'export function demoHashes(){throw Error("Recording intake disabled")}' }))
  context.onResolve({filter:/^\.\/recheck\.ts$/},()=>({path:'scenes',namespace:'sample-data'}))
  context.onLoad({filter:/.*/,namespace:'sample-data'},()=>({contents:`
    const examples=JSON.parse(${JSON.stringify(fixtures)})
    export class RecheckError extends Error{}
    export async function exampleTakes(){return examples.map(x=>x.take)}
    export async function recheck(take){
      const row=examples.find(x=>JSON.stringify(x.take)===JSON.stringify(take))
      if(!row)throw Error('Only the three bundled simulations have measured reports.')
      return row.report
    }
  `}))
  context.onResolve({filter:/^\.\/prepareRequest\.ts$/},()=>({path:'prepare',namespace:'review-prepare'}))
  context.onLoad({filter:/.*/,namespace:'review-prepare'},()=>({contents:'export function prepareRequest(){throw Error("Preparation disabled in reviewer")}'}))
  context.onResolve({filter:/^\.\/miningRequest\.ts$/},()=>({path:'mining',namespace:'review-mining'}))
  context.onLoad({filter:/.*/,namespace:'review-mining'},()=>({contents:'export function miningRequest(){throw Error("Mining disabled in reviewer")}'}))
  context.onResolve({filter:/^\.\/team\.ts$/},()=>({path:'team',namespace:'review-team'}))
  context.onLoad({filter:/.*/,namespace:'review-team'},()=>({contents:'export function teamRequest(){throw Error("No team storage in reviewer")}'}))
  context.onResolve({filter:/^\.\/sarvam\.ts$/},()=>({path:'offline',namespace:'review'}))
  context.onLoad({filter:/.*/,namespace:'review'},()=>({contents:
   "export const configured=false,edition='review',budget=0,usage=()=>0;"+
   "export function listen(){throw Error('No Sarvam services in offline review.')}"+
   "export const interpret=listen,voice=listen;"}))
 }
}
async function bundle(entry,format){
 const result=await build({entryPoints:[entry],format,platform:'node',target:'node22',bundle:true,write:false,
  minify:true,legalComments:'inline',plugins:[offline],metafile:true,
  define:{'process.env.WS_NO_BUFFER_UTIL':'true','process.env.WS_NO_UTF_8_VALIDATE':'true'}})
 const modules=Object.keys(result.metafile.inputs)
 if(modules.some(k=>/server\/(sarvam|relay|team|identity|recheck|pixelWorker|releaseZip|demoClips|miningJobs|miningRequest|prepareRequest)\.ts$/.test(k)||k.includes('scripts/semantic/gateway.ts')||
    k.includes('@napi-rs/canvas')))throw Error('Unexpected service in offline build.')
 if(entry==='server/start.ts'&&!modules.includes('sample-data:scenes'))throw Error('Portable sample data missing.')
 return result.outputFiles[0].contents
}
if(existsSync('.env'))process.loadEnvFile('.env')
const key=process.env.SARVAM_API_KEY
const files=new Map()
function put(name,data){
 const contents=Buffer.from(data)
 if(key&&contents.includes(key))throw Error('Credential found in package input.')
 if(files.has(name))throw Error('Duplicate package file.')
 files.set(name,contents)
}
function copy(path,name=path){
 if(!lstatSync(path).isFile())throw Error('Expected a regular package input.')
 put(name,readFileSync(path))
}
const publicFiles=['index.html','bench.html','bench.js','bench.json','registration.json','language.json','station.svg','favicon.svg','mic.js']
for(const name of publicFiles){
 if(name==='index.html')put('dist/'+name,readFileSync('dist/'+name,'utf8').replace('<html lang="en">','<html lang="en" data-edition="review">'))
 else copy('dist/'+name)
}
for(const name of readdirSync('dist/assets').sort()){
 if(!/^[\w-]+\.(mp4|css|js|woff2)$/.test(name)&&!/^field-(so101|ur5|d1v1)\.json$/.test(name))throw Error('Unexpected built asset.')
 copy('dist/assets/'+name)
}
const recordings=new Set()
for(const key of ['ur5','so101','d1v1']){
 const pack=JSON.parse(files.get('dist/assets/field-'+key+'.json').toString())
 for(const e of pack.episodes)for(const c of e.cameras){
  const path='dist/assets/'+c.file
  if(createHash('sha256').update(files.get(path)).digest('hex')!==c.sha256)throw Error('Camera mismatch.')
  recordings.add(path)
 }
}
if(recordings.size!==256)throw Error('Incomplete camera index.')
// Keep the guide usable when the portable folder is the only installation.
function guide(name){
 const path='docs/'+name+'.md'
 if(!lstatSync(path).isFile())throw Error('Expected a regular guide.')
 return readFileSync(path,'utf8').replaceAll('http://127.0.0.1:4173/','http://127.0.0.1:4174/')
}
put('docs/field.md',guide('field').replace('[team workspace](workspace.md)','team workspace guide in the source edition (`docs/workspace.md`)'))
put('docs/mining.md',guide('mining').replace('[desktop labeler](../scripts/semantic/labeler-guide.md)','desktop labeler (see `README.md` in the separate `Kinetic-labeler.zip`)'))
copy('scripts/semantic/read_training.py')
copy('scripts/semantic/forecast.py')
copy('scripts/robotics/field.py')
if([...files.keys()].filter(k=>k.endsWith('.mp4')&&!recordings.has(k)).length!==3)throw Error('Demo recordings missing.')
copy('src/type/OFL.txt','licenses/questrial.txt')
copy('scripts/launch.mjs','launch.mjs')
copy('scripts/robotics/align.py')
put('README.md',guide('reviewer').replace(/\]\((field|mining)\.md/g,'](docs/$1.md'))
for(const [path,bytes] of files){
 if(!path.endsWith('.md'))continue
 for(const [,link] of bytes.toString().matchAll(/\]\(([^)\n]+)\)/g)){
  if(/^https?:\/\//.test(link))continue
  const [file,anchor]=link.split('#')
  const target=file?posix.join(posix.dirname(path),decodeURIComponent(file)):path
  const doc=files.get(target)
  if(!doc)throw Error('Missing portable guide link in '+path+': '+link)
  if(!anchor||!target.endsWith('.md'))continue
  const sections=[...doc.toString().matchAll(/^#+ (.+)$/gm)].map(([,title])=>title.toLowerCase().replace(/[^\w -]/g,'').trim().replaceAll(' ','-'))
  if(!sections.includes(anchor))throw Error('Missing portable guide section in '+path+': '+link)
 }
}
for(const n of ['react','react-dom','scheduler','lucide-react','ws','zod','fflate','vite','three']){
 copy('node_modules/'+n+'/LICENSE'+(n==='vite'?'.md':''),'licenses/'+n+'.txt')
}
put('station.cjs',await bundle('server/start.ts','cjs'))
put('scripts/robotics/read.mjs',await bundle('scripts/robotics/read.mts','esm'))
put('Start Kinetic Review.command',`#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
 echo 'Install Node 22.13 or newer, then reopen this launcher.'
 exit 1
fi
exec node launch.mjs --open
`)
const manifest=Object.fromEntries([...files].map(([name,data])=>[name,createHash('sha256').update(data).digest('hex')]))
put('files.json',JSON.stringify(manifest,null,2)+'\n')
const tree={}
for(const [path,data] of files){
 tree['Kinetic-review/'+path]=[data,{level:path.endsWith('.mp4')?0:6,os:3,attrs:(path.endsWith('.command')?0o100755:0o100644)*65536,mtime:new Date(2020,0,1)}]
}
const archive=zipSync(tree,{level:6})
const checked=unzipSync(archive)
for(const [name,bytes] of files)if(!bytes.equals(checked['Kinetic-review/'+name]))throw Error('Package verification failed.')
mkdirSync('.runtime',{recursive:true})
const output='.runtime/Kinetic-review.zip'
writeFileSync(output+'.tmp',archive)
renameSync(output+'.tmp',output)
console.log('Offline review ZIP · '+files.size+' files · '+archive.length+' bytes · '+output)
