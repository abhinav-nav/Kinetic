// Standalone companion to the public reviewer. All execution and credentials stay on the operator's computer.
import {parseArgs} from 'node:util'
import {dirname,join,resolve,relative,isAbsolute,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdirSync,existsSync,rmSync,writeFileSync,realpathSync,lstatSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {Gateway,hash} from './gateway.ts'
import {folder,checkFolder,prepareFolder} from './folder.ts'
import {picture,root,tableImages} from './evidence.ts'

const help=`Kinetic • Sarvam labeler
Run with Node.js 22.13+ on a prepared UR5 or SO-101 folder.
  node label.mjs ./prepared                             Offline inspection
  node label.mjs ./prepared --preview                   Preview the selected crops offline
  node label.mjs ./prepared --cached                    Reuse your own local response cache
  node label.mjs ./prepared --use-credits --send-crops   Send evidence to Sarvam with your account
Only the last command can call Sarvam. See README.md for scope, storage and cost controls.`

async function readKey(){
 if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('Live inference needs your own Sarvam API key. Run in a terminal or provide SARVAM_API_KEY through your environment.')
 process.stdout.write('Your Sarvam API key (hidden, never saved) › ')
 const stdin=process.stdin,wasRaw=stdin.isRaw
 stdin.setRawMode(true)
 stdin.resume()
 try{
  const value=await new Promise<string>((done,fail)=>{
   let key=''
   function read(buf:Buffer){
    for(const ch of buf.toString()){
     if(ch==='\r'||ch==='\n'){stdin.off('data',read);done(key.trim());return}
     if(ch==='\u0003'||ch==='\u0004'||ch==='\u001b'){stdin.off('data',read);fail(Error('Canceled.'));return}
     if(ch==='\u007f'||ch==='\b')key=key.slice(0,-1)
     else if(ch>='!'&&ch<='~'&&key.length<1024)key+=ch
    }
   }
   stdin.on('data',read)
   stdin.once('end',()=>fail(Error('Input closed.')))
  })
  if(!value)throw Error('No key supplied. Nothing sent.')
  return value
 }finally{stdin.setRawMode(wasRaw);stdin.pause();process.stdout.write('\n')}
}

function preview(dir:string){
 const {bytes,layout,jobs,pairs}=prepareFolder(dir)
 const cards:string[]=[]
 const add=(jpg:Buffer,title:string)=>cards.push('<figure><img loading="lazy" alt="Selected camera frame" src="data:image/jpeg;base64,'+jpg.toString('base64')+'"><figcaption>'+title+'</figcaption></figure>')
 for(const j of jobs)add(picture(j.camera,j.wrist,false,dir),'Episode '+j.id+' · wrist · frame '+j.wrist)
 for(const pair of pairs){
  const [a,b]=tableImages(layout.p,layout.external,pair,dir)
  add(a,'Episode '+pair.first+' · table before · frame '+pair.left)
  add(b,'Episode '+pair.last+' · table after · frame '+pair.right)
 }
 const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const tasks=[...new Set(layout.p.episodes.map(e=>e.task))].map(t=>'<li>'+escape(t)+'</li>').join('')
 const path='preview-'+hash(bytes).slice(0,12)+'.html'
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';img-src data:;style-src \'unsafe-inline\'"><title>Kinetic · Check selected crops</title><style>body{max-width:1270px;margin:4vw auto;padding:0 3vw;font:16px/1.55 system-ui;color:#16191f}h1{font-size:clamp(30px,5vw,56px);line-height:1.06;letter-spacing:-.05em}p,li{max-width:67ch;overflow-wrap:anywhere}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(310px,100%),1fr));gap:22px}figure{margin:0}img{width:100%;aspect-ratio:1.7;object-fit:contain;background:#101114;border-radius:6px}figcaption{font-size:14px}</style><body><b>/// Kinetic</b> · Offline preview<h1>'+cards.length+' selected images</h1><p>Only run live labelling if you may share every selected crop and task below with Sarvam. Check that the jaws and work surface are visible. Live requests also include derived observations and proposed instructions.</p><h2>Source tasks</h2><ul>'+tasks+'</ul><h2>Camera evidence</h2><main>'+cards.join('')+'</main></body></html>'
 if(existsSync(path))throw Error('A preview already exists. Open '+path+' or remove it before regenerating.')
 writeFileSync(path,html,{flag:'wx',mode:0o600})
 console.log('Offline preview saved beside label.mjs as '+path+' · '+cards.length+' images. Nothing sent.')
}

async function main(){
 const envKey=process.env.SARVAM_API_KEY?.trim()
 delete process.env.SARVAM_API_KEY
 const {values,positionals}=parseArgs({allowPositionals:true,options:{
  help:{type:'boolean'},check:{type:'boolean'},preview:{type:'boolean'},cached:{type:'boolean'},
  'use-credits':{type:'boolean'},'send-crops':{type:'boolean'},'limit-inr':{type:'string'}
 }})
 if(values.help||!positionals.length&&!Object.keys(values).length){console.log(help);return}
 if(positionals.length!==1||!positionals[0].trim())throw Error(help)
 const live=!!values['use-credits']
 if(live!==!!values['send-crops'])throw Error('A live run needs both --use-credits and --send-crops. Nothing sent.')
 if([values.check,values.preview,values.cached,live].filter(Boolean).length>1)throw Error('Choose exactly one mode. The check, preview and cache modes are offline.')
 const limit=Number(values['limit-inr']??9)
 if((!live&&values['limit-inr']!==undefined)||!Number.isFinite(limit)||limit<=0||limit>9)throw Error('Use --limit-inr only for live runs, above 0 and at most 9.')
 const dir=realpathSync(resolve(positionals[0]))
 const here=realpathSync(dirname(fileURLToPath(import.meta.url)))
 const result=await checkFolder(dir)
 console.log(JSON.stringify(result,null,2))
 if(!live&&!values.cached&&!values.preview){
  console.log(result.savedLabels?'Verified existing proposals. Open this folder in Kinetic.':'No calls made. Add --preview to inspect the images before sharing.')
  return
 }
 const rel=relative(dir,here)
 if(rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel))throw Error('Extract the labeler outside your data folder to keep its cache and previews private.')
 if(!values.preview&&result.savedLabels)throw Error('Labels already exist. Review them or archive kinetic-labels.json before running again.')
 process.chdir(here)
 process.umask(0o077)
 for(const path of ['.runtime',root,root+'/frames']){
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(stat&&!stat.isDirectory())throw Error('Extract the labeler into a new, private directory.')
 }
 try{execFileSync('ffmpeg',['-version'],{stdio:'ignore',timeout:10000})}
 catch{throw Error('Install FFmpeg and make the ffmpeg command available before continuing.')}
 mkdirSync(root,{recursive:true,mode:0o700})
 const lock=join(root,'job.lock')
 if(existsSync(lock))throw Error('A job is already running. See README.md for recovery after an interruption.')
 mkdirSync(lock,{mode:0o700})
 try{
  if(values.preview){preview(dir);return}
  if(live)console.log('Live mode · your Sarvam account will receive selected crops, tasks, observations and proposed labels. Local estimated limit ₹'+limit+'. Provider charges may differ.')
  const credential=live?envKey||await readKey():undefined
  const client=new Gateway(live,limit,credential)
  await folder(client,dir)
  const check=await checkFolder(dir)
  console.log('Verified '+check.savedLabels+' proposals from '+client.receipts.size+' distinct requests. Reopen the prepared folder in Kinetic to review the labels.')
 }finally{rmSync(lock,{recursive:true})}
}
main().catch(e=>{
 const message=e instanceof Error?e.message:'Check the prepared folder.'
 console.error('Kinetic · '+(message.startsWith('Command failed')?'Review the camera files and FFmpeg installation.':message))
 process.exitCode=1
})
