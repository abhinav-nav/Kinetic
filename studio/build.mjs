// Run after package:web. Keep private state, build tools and the labeler runner out of the served app.
import {build} from 'esbuild'
import {copyFileSync,readFileSync,mkdirSync,writeFileSync} from 'node:fs'
const outdir='.runtime/studio-web'
await build({entryPoints:['studio/web/columns.ts'],bundle:true,format:'iife',globalName:'csvMap',minify:true,outfile:'.runtime/offline-columns.js'})
mkdirSync(outdir,{recursive:true})
await build({entryPoints:{studio:'studio/web/App.tsx',folder:'studio/web/folder.ts'},bundle:true,format:'esm',
 outdir,jsx:'automatic',target:'es2022',minify:true,loader:{'.woff2':'file'},legalComments:'inline'})
copyFileSync('studio/web/index.html',outdir+'/index.html')
const p=JSON.parse(readFileSync('public/assets/field-ur5.json','utf8'))
const unique=new Set()
const keep=new Set()
for(const e of p.episodes){
 if(e.part==='full'&&!unique.has(e.source)&&keep.size<6){
  unique.add(e.source);keep.add(e.id)
 }
}
if(keep.size!==6)throw Error('Incomplete UR5 example')
const sample=p.csv.trimEnd().split(/\r?\n/).filter((r,i)=>!i||keep.has(Number(r.split(',',1)[0]))).join('\n')+'\n'
writeFileSync(outdir+'/ur5-example.csv',sample)
console.log('Policy Studio built with six independent UR5 recordings')
