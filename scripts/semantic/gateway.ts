import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import {z} from 'zod'

const root='.runtime/semantic'
const prices={'sarvam-105b-conversations':[10,25],'sarvam-105b':[10,25],'sarvam-prism':[4,0],clef:[20,0],'embeddinggemma-2':[2,0]} as const
export type Model=keyof typeof prices
const reservation:Record<Model,number>={'sarvam-105b-conversations':.025,clef:.045,'sarvam-105b':.05,'sarvam-prism':.009,'embeddinggemma-2':.025}
const Usage=z.object({model:z.string(),input:z.number(),output:z.number(),ms:z.number(),estimatedINR:z.number(),time:z.string()})
export type Usage=z.infer<typeof Usage>
export const hash=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex')
const lastStart=new Map<string,number>()
export class Gateway{
 readonly receipts=new Map<string,Usage>()
 readonly cacheHits=new Set<string>()
 private readonly key?:string
 constructor(readonly live:boolean,readonly limit=9,credential?:string,private readonly signal?:AbortSignal){
  if(live){
   if(credential===undefined&&existsSync('.env'))process.loadEnvFile('.env')
   this.key=credential??process.env.SARVAM_API_KEY
   if(!this.key)throw Error('A server-side Sarvam key is required for a live run.')
  }
  mkdirSync(root,{recursive:true,mode:0o700})
 }
 async call(model:Model,args:Record<string,unknown>){
  this.signal?.throwIfAborted()
  const path=model.startsWith('sarvam-105b')?'chat/completions':model==='embeddinggemma-2'?'embeddings':'systemone'
  const body=JSON.stringify({...args,model}),id=hash(body)
  const file=root+'/'+id+'.json'
  if(existsSync(file)){
   const cache=JSON.parse(readFileSync(file,'utf8'))
   if(!this.receipts.has(id))this.cacheHits.add(id)
   this.receipts.set(id,Usage.parse(cache.usage))
   return {id,result:cache.result}
  }
  if(!this.live)throw Error('No cached result for '+model+'. Re-run with --use-credits to allow live inference.')
  if(body.length>540000)throw Error('Request too large')
  for(let i=0;i<3;i++){
   const stamp=Date.now(),start=Math.max(stamp,(lastStart.get(path)??0)+(path==='chat/completions'?1080:550))
   lastStart.set(path,start)
   if(start>stamp)await sleep(start-stamp,undefined,{signal:this.signal})
   this.signal?.throwIfAborted()
   const ledger=root+'/meter.json'
   const charge=(delta:number)=>{
    const total=existsSync(ledger)?Number(JSON.parse(readFileSync(ledger,'utf8')).spent):0
    if(!Number.isFinite(total)||total<0||total+delta>this.limit&&delta>0)throw Error('Local semantic run spending limit reached.')
    writeFileSync(ledger+'.tmp',JSON.stringify({spent:+(total+delta).toFixed(6)}),{mode:0o600})
    renameSync(ledger+'.tmp',ledger)
   }
   charge(reservation[model])
   const now=Date.now()
   const response=await fetch('https://api.sarvam.ai/v2/'+path,{method:'POST',redirect:'error',signal:this.signal?AbortSignal.any([this.signal,AbortSignal.timeout(48000)]):AbortSignal.timeout(48000),
    headers:{'api-subscription-key':this.key!,'content-type':'application/json'},body})
   if(!response.ok){
    await response.body?.cancel()
    if((response.status===429||response.status>=500)&&i<2){await sleep(5000*(i+1),undefined,{signal:this.signal});continue}
    throw Error(model+' HTTP '+response.status)
   }
   const json=await response.json() as any
   const input=json.usage?.input_tokens??json.usage?.prompt_tokens
   const output=json.usage?.output_tokens??json.usage?.completion_tokens??0
   const estimatedINR=Number.isSafeInteger(input)&&Number.isSafeInteger(output)?
    (prices[model][0]*input+prices[model][1]*output)/1e6:reservation[model]
   const usage=Usage.parse({model,input:input??0,output,estimatedINR,ms:Date.now()-now,time:new Date(now).toISOString()})
   charge(estimatedINR-reservation[model])
   const result=model.startsWith('sarvam-105b')?json.choices?.[0]?.message?.content:model==='embeddinggemma-2'?json.data:json.answers
   if(result==null)throw Error(model+' returned no answer')
   // Never cache source media, prompts, authentication headers or reasoning traces.
   writeFileSync(file+'.tmp',JSON.stringify({usage,result}),{mode:0o600})
   renameSync(file+'.tmp',file)
   this.receipts.set(id,usage)
   return {id,result}
  }
  throw Error(model+' unavailable')
 }
}
export async function pool<T,U>(items:T[],f:(item:T,i:number)=>Promise<U>,concurrency=3){
 let next=0,failed=false
 const out:U[]=[]
 await Promise.all(Array.from({length:concurrency},async()=>{
  while(!failed&&next<items.length){
   const i=next++
   try{out[i]=await f(items[i],i)}catch(e){failed=true;throw e}
  }
 }))
 return out
}
export const choice=(instructions:string,criteria:Record<string,string>)=>({type:'choice',instructions,criteria})
export function answer(x:any,options:string[]){
 const p=z.record(z.string(),z.number().min(0).max(1)).parse(x?.probabilities)
 if(!options.includes(x.choice)||options.some(v=>p[v]===undefined)||Math.abs(Object.values(p).reduce((s,y)=>s+y,0)-1)>.02)throw Error('Unexpected decision probabilities')
 return {choice:String(x.choice),probabilities:Object.fromEntries(options.map(k=>[k,+p[k].toFixed(5)]))}
}
