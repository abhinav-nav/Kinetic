// Only ship built public assets, the reference camera inputs and stateless handlers.
import {build} from 'esbuild'
import {createHash} from 'node:crypto'
import {mkdirSync,existsSync,writeFileSync,readFileSync,cpSync,copyFileSync,renameSync,rmSync,readdirSync,statSync} from 'node:fs'
import {picture} from './semantic/evidence.ts'
import manifest from '../studio/reference/decisions.json'
import {execFileSync} from 'node:child_process'
const root='.runtime/kinetic-vercel',out=root+'/public'
if(existsSync('.env')) process.loadEnvFile('.env')
const credential=process.env.SARVAM_API_KEY
const source='.runtime/kinetic-policy-studio'
if(existsSync(source))rmSync(source,{recursive:true})
execFileSync('python3',['studio/offline/make.py','.runtime/studio-wasm','.runtime/Kinetic-Train.html','.runtime/studio-worker.js'])
execFileSync('python3',['studio/static.py'],{stdio:'inherit'})
for(const path of [out,root+'/api',root+'/studio']){
 rmSync(path,{recursive:true,force:true})
 mkdirSync(path,{recursive:true})
}
cpSync(source+'/assets',out+'/assets',{recursive:true})
const worker='/assets/fit-worker-'+createHash('sha256').update(readFileSync('.runtime/studio-worker.js')).digest('hex').slice(0,16)+'.js'
renameSync('.runtime/studio-worker.js',out+worker)
cpSync('studio/templates',out+'/templates',{recursive:true})
execFileSync('uv',['build','--python','3.12','--wheel','studio/sdk','-o','.runtime/studio-web'],{env:{...process.env,SOURCE_DATE_EPOCH:'1704067200'}})
const wheel='kinetic_policy_client-1.1.0-py3-none-any.whl'
copyFileSync('.runtime/studio-web/'+wheel,out+'/templates/'+wheel)
copyFileSync('studio/replay_project.py',out+'/templates/replay_project.py')
copyFileSync(source+'/favicon.svg',out+'/favicon.svg')
copyFileSync('node_modules/@zip.js/zip.js/LICENSE',out+'/zip-js-license.txt')
cpSync('operator/samples',out+'/operator',{recursive:true})
copyFileSync('operator/demo.html',out+'/demo.html')
copyFileSync('operator/reviewer.txt',out+'/operator/reviewer.txt')
copyFileSync('operator/kinetic-ur5-brief.pdf',out+'/kinetic-ur5-brief.pdf')
writeFileSync(out+'/index.html',readFileSync(source+'/index.html','utf8').replace('data-studio="browser"','data-studio="browser" data-operator="yes"'))
writeFileSync(out+'/train.html',readFileSync(source+'/train.html','utf8').replace('<a href="/?station&amp;set=ur5&amp;episode=14&amp;labels">Review data</a>','<a href="/cloud">Cloud fit</a>'))
const config=JSON.parse(readFileSync(source+'/vercel.json','utf8'))
config.outputDirectory='public'
config.functions={'api/operator.mjs':{maxDuration:60},'api/fit.py':{maxDuration:60,includeFiles:'studio/**',excludeFiles:'public/**'}}
for(const rule of config.headers)rule.headers=rule.headers.filter((h:{key:string})=>h.key!=='Permissions-Policy')
config.headers.push({source:'/(.*)',headers:[{key:'Permissions-Policy',value:'microphone=(self), camera=(), geolocation=()'}]})
config.headers.push({source:'/(review|cloud|studio|run|demo)',headers:[{key:'Content-Security-Policy',value:"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:"}]})
writeFileSync(root+'/vercel.json',JSON.stringify(config,null,2))
for(const [route,name,title] of [['run','ComparisonRun','Policy comparison'],['studio','ProjectStudio','Studio'],['cloud','CloudFit','Cloud fit'],['review','OperatorReview','Operator review']]){
 const result=await build({stdin:{contents:"import {createRoot} from 'react-dom/client'; import App from './src/"+name+".tsx'; createRoot(document.getElementById('root')).render(<App/>)",resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'browser',define:{KINETIC_WORKER:JSON.stringify(worker)},format:'esm',target:'es2022',minify:true,jsx:'automatic',loader:{'.woff2':'file'},metafile:true,outdir:out+'/assets',entryNames:route+'-[hash]'})
 const files=Object.keys(result.metafile.outputs).map(p=>p.slice(out.length))
 writeFileSync(out+'/'+route+'.html',`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kinetic · ${title}</title><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="${files.find(x=>x.endsWith('.css'))}"></head><body><div id="root"></div><script type="module" src="${files.find(x=>x.endsWith('.js'))}"></script></body></html>`)
}
const pack=JSON.parse(readFileSync('public/assets/field-ur5.json','utf8'))
const crops:Record<string,string>={}
for(const e of manifest.episodes){
 if(!manifest.split.train.includes(e.id))continue
 for(const p of e.picks){
  const jpg=picture(pack.episodes[e.id].cameras[1],p.frame)
  crops[e.id+'-'+p.frame]='data:image/jpeg;base64,'+jpg.toString('base64')
 }
}
await build({entryPoints:['server/operator-api.ts'],bundle:true,platform:'node',target:'node22',format:'esm',minify:true,
 // SDK 0.0.42 leaves the queue interval alive after a session and detaches the
 // socket promise. Scope cleanup to this socket, never to other visitors' sessions.
 plugins:[{name:'samvaad-node-lifecycle',setup(builder){
  builder.onLoad({filter:/@sarvam[\\/]voice-agents-sdk[\\/]dist[\\/]modules[\\/]socket-manager\.js$/},({path})=>{
   const code=readFileSync(path,'utf8')
   const loop='this.runWebSocketLoop(wsUrl);'
   const timer='setInterval(() => this.flushSendQueue(), 100);'
   if(code.split(timer).length!==3||code.split(loop).length!==2)throw Error('Recheck Voice Agents session cleanup for this SDK version')
   return {loader:'js',contents:code
    .replace(loop,'this.runWebSocketLoop(wsUrl).catch(()=>{this.shouldStop=true;this.connectedEvent?.resolve();this.ws?.close()});')
    .replaceAll(timer,'if(ws.readyState===1){const flushTimer='+timer+'ws.addEventListener("close",()=>clearInterval(flushTimer),{once:true})}')}
  })
 }}],
 external:['react-native'],drop:['console'],banner:{js:"import {createRequire as makeRequire} from 'node:module';const require=makeRequire(import.meta.url);"},
 outfile:root+'/api/operator.mjs',define:{KINETIC_CROPS:JSON.stringify(crops)}})
for(const name of ['__init__','cloud','ingest','policy','predict'])copyFileSync('studio/'+name+'.py',root+'/studio/'+name+'.py')
writeFileSync(root+'/api/fit.py','from studio.cloud import serverless as app\n')
writeFileSync(root+'/requirements.txt','numpy==2.2.6\npyarrow==20.0.0\n')
writeFileSync(root+'/.python-version','3.12\n')
const allowed=['public','api','studio','requirements.txt','.python-version','vercel.json','.gitignore','.vercel']
for(const item of readdirSync(root))if(!allowed.includes(item))throw Error('Unexpected entry '+item)
const files=readdirSync(root,{recursive:true,encoding:'utf8'}).filter(s=>!s.startsWith('.vercel')&&statSync(root+'/'+s).isFile())
for(const path of files){
 const data=readFileSync(root+'/'+path)
 if((credential&&data.includes(credential))||data.includes('BEGIN PRIVATE KEY')||data.includes('/Users/'))throw Error('Unexpected confidential input '+path)
}
const sop=JSON.parse(readFileSync('operator/operator-ocr-sample.json','utf8'))
if(createHash('sha256').update(readFileSync(out+'/kinetic-ur5-brief.pdf')).digest('hex')!==sop.sourceSha256)throw Error('Sample changed')
console.log('Assembled',files.length,'files with',Object.keys(crops).length,'reference wrist crops in',root)
