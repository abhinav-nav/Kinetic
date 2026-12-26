import {build} from 'vite'
import {build as bundle} from 'esbuild'
import {existsSync,readFileSync,readdirSync,lstatSync,mkdirSync,writeFileSync,renameSync} from 'node:fs'
import {zipSync} from 'fflate'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'

const root=resolve('.runtime/public-build')
const site=root+'/site'
await build({mode:'web',envFile:false,publicDir:false,logLevel:'error',build:{outDir:site,emptyOutDir:true,sourcemap:false}})
if(existsSync('.env'))process.loadEnvFile('.env')
const key=process.env.SARVAM_API_KEY
const files=Object.create(null),index=Object.create(null)
function put(name,bytes){
 if(files[name]||key&&bytes.includes(key))throw Error('Duplicate or sensitive build input')
 files[name]=bytes
}
function regular(path){
 if(!lstatSync(path).isFile())throw Error('Expected regular input')
 return readFileSync(path)
}
function copy(name,path){
 const data=regular(path)
 put(name,data)
 if(name!==path)writeFileSync(root+'/'+name,data)
}
function asset(name,path){
 const data=regular(path)
 if(/\.(?:js|html|json|css)$/.test(name)&&/\/api\/|SARVAM_API_KEY|\/Users\/|\.runtime\/|api\.sarvam\.ai|[?]station=workspace|[?]station=capture|[?]station=recorder/.test(data.toString('utf8')))
  throw Error('Private route or local resource in '+name)
 put('site/'+name,data)
 index[name]=createHash('sha256').update(data).digest('hex')
 if(site+'/'+name!==path)writeFileSync(site+'/'+name,data)
}
asset('index.html',site+'/index.html')
asset('favicon.svg','public/favicon.svg')
for(const file of readdirSync(site+'/assets').sort()){
 if(!/^[\w-]+\.(?:js|css|woff2)$/.test(file))throw Error('Unexpected web bundle file '+file)
 asset('assets/'+file,site+'/assets/'+file)
}
// Select only the three approved reference sets and the clips in their manifests.
let clips=0
for(const key of ['ur5','so101','d1v1']){
 const name='assets/field-'+key+'.json'
 asset(name,'public/'+name)
 const pack=JSON.parse(files['site/'+name].toString('utf8'))
 for(const ep of pack.episodes)for(const camera of ep.cameras){
  if(!/^field-(ur5|so101|d1v1)-\d+-\d+\.mp4$/.test(camera.file))throw Error('Unexpected clip name')
  const file='assets/'+camera.file
  asset(file,'public/'+file)
  if(index[file]!==camera.sha256)throw Error('Unexpected camera checksum')
  clips++
 }
}
if(clips!==256)throw Error('Incomplete reference data')

// A separate offline download. Do not load or execute the provider client on the site.
const runner=await bundle({entryPoints:['scripts/semantic/labeler.ts'],bundle:true,write:false,metafile:true,
 platform:'node',format:'esm',target:'node22',sourcemap:false,legalComments:'inline'})
const inputs=Object.keys(Object.values(runner.metafile.outputs)[0].inputs)
if(inputs.some(path=>!/^((scripts\/semantic|src)\/[\w-]+\.ts|node_modules\/zod\/.*\.js)$/.test(path)))throw Error('Unexpected labeler module')
const companion={
 'label.mjs':Buffer.from(runner.outputFiles[0].contents),
 'README.md':regular('scripts/semantic/labeler-guide.md'),
 'field.py':regular('scripts/robotics/field.py'),
 'ZOD-LICENSE.txt':regular('node_modules/zod/LICENSE')
}
for(const file of Object.values(companion)){
 if(key&&file.includes(key)||file.includes('/Users/')||file.includes('BEGIN PRIVATE KEY'))throw Error('Sensitive local content in the companion')
}
const download='assets/Kinetic-labeler.zip'
const zip=zipSync(companion,{level:6,mtime:new Date(2020,0,1)})
writeFileSync(site+'/'+download,zip)
asset(download,site+'/'+download)
for(const k of ['serve.mjs','Dockerfile','README.md','.dockerignore'])copy(k,'deploy/'+k)
for(const [name,value] of [['inventory.json',index],['package.json',{name:'kinetic-public',private:true,version:'1.0.0',engines:{node:'>=22.13'},scripts:{start:'node serve.mjs'}}]]){
 const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n')
 put(name,bytes)
 writeFileSync(root+'/'+name,bytes)
}
const out=resolve(process.argv[2]??'.runtime')
mkdirSync(out,{recursive:true})
const result=zipSync(files,{level:0,mtime:new Date(2020,0,1)})
writeFileSync(out+'/Kinetic-web.zip.part',result)
renameSync(out+'/Kinetic-web.zip.part',out+'/Kinetic-web.zip')
console.log('Public distribution · '+Object.keys(index).length+' static files · '+clips+' physical clips · '+result.length+' bytes')
