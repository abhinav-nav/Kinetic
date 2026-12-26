import {readFileSync,writeFileSync,existsSync,mkdirSync,rmSync} from 'node:fs'
import {Gateway} from './gateway.ts'
import {input,keys,root,visual,type Robot,type Pick} from './evidence.ts'
import {annotate} from './annotate.ts'
import {checkFolder,folder} from './folder.ts'
import type {Label,Score} from '../../src/semantic.ts'

import {parseArgs} from 'node:util'
const {values}=parseArgs({options:{check:{type:'boolean'},'use-credits':{type:'boolean'},folder:{type:'string'},'send-crops':{type:'boolean'}}})
const live=!!values['use-credits']
if(values.check){
 if(!values.folder?.trim()||live||values['send-crops'])throw Error('Use --check with --folder alone. This inspection is offline.')
 console.log(JSON.stringify(await checkFolder(values.folder),null,2))
}else await mine()

async function mine(){
 const client=new Gateway(live)
 const lock=root+'/job.lock'
 if(existsSync(lock))throw Error('A semantic job is already in progress. Check the running job before clearing its lock.')
 mkdirSync(lock)
 try{
  if(values.folder!==undefined){
   if(!values.folder.trim()||live&&!values['send-crops'])throw Error('Specify a prepared folder. Live folder requests require --send-crops in addition to --use-credits.')
   await folder(client,values.folder)
  }else await bundled(client)
 }finally{rmSync(lock,{recursive:true})}
}

async function bundled(client:Gateway){
 await visual(client,[...keys])
 const windows:NonNullable<Label['window']>[]=JSON.parse(readFileSync(root+'/scene.json','utf8'))
 const datasets={} as Record<Robot,Label[]>
 for(const k of keys){
  const {p}=input(k)
  const picks:(Pick&{target:Score})[]=JSON.parse(readFileSync(root+'/'+k+'-predictions.json','utf8'))
  const {labels,swaps}=await annotate(client,p,picks,k==='ur5'?windows:[],true)
  writeFileSync(root+'/'+k+'-controls.json',JSON.stringify(swaps))
  datasets[k]=labels
  writeFileSync(root+'/'+k+'-labels.json',JSON.stringify(labels,null,2))
 }
 const receipts=Object.fromEntries(client.receipts)
 writeFileSync(root+'/run.json',JSON.stringify({datasets,receipts}))
 console.log('Unique model requests',client.receipts.size)
}
