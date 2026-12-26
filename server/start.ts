import {align} from './align.ts'
import http from 'node:http'
import {readFile} from 'node:fs/promises'
import {staticAsset} from './static.ts'
import {WebSocketServer} from 'ws'
import {z} from 'zod'
import {configured,usage,budget,listen,interpret,voice,edition} from './sarvam.ts'
import {execFile} from 'node:child_process'
import {teamRequest} from './team.ts'
import {miningRequest} from './miningRequest.ts'
import {sampleRequest} from './sampleRequest.ts'
const port=Number(process.env.PORT||4173)
const validHost=(h?:string)=>h==='127.0.0.1:'+port||h==='localhost:'+port
const same=(req:http.IncomingMessage)=>validHost(req.headers.host)&&req.headers.origin==='http://'+req.headers.host
const Input=z.object({text:z.string().trim().min(2).max(240)})
const Speech=z.object({task:z.object({object:z.enum(['red','green']),bin:z.enum(['blue','gold'])}),status:z.enum(['review','ready','bin','block']),lang:z.enum(['hi-IN','en-IN'])})
let count=0,since=Date.now()
function allow(){
 if(Date.now()-since>60000){since=Date.now();count=0}
 return ++count<=24
}
const server=http.createServer(async(req,res)=>{
 const path=(req.url||'').split('?')[0]
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self' ws://127.0.0.1:"+port+" ws://localhost:"+port+"; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' data: blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
 const json=(code:number,data:object)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
 if(!validHost(req.headers.host))return json(403,{error:'Local station only'})
 try{
  if(req.method==='GET'&&path==='/api/status')return json(200,{station:'kinetic-v1',edition,configured,usage:usage(),budget})
  if(req.method==='POST'&&path.startsWith('/api/')){
   if(path==='/api/prepare'){
    if(!same(req)||req.headers['content-type']!=='application/octet-stream')return json(403,{error:'Use the local application'})
    if(edition!=='station')return json(404,{error:'Preparation requires the full local station.'})
    if(!allow())return json(429,{error:'Station rate limit. Retry in one minute.'})
    const {prepareRequest}=await import('./prepareRequest.ts')
    return await prepareRequest(req,res)
   }
   if(!same(req)||req.headers['content-type']!=='application/json')return json(403,{error:'Use the local application'})
   if(path.startsWith('/api/mining/')){
    if(edition!=='station')return json(404,{error:'Mining requires the full local station.'})
    const action=path.slice('/api/mining/'.length)
    if(action==='submit'&&!allow())return json(429,{error:'Station rate limit'})
    return await miningRequest(req,action,json)
   }
   if(path.startsWith('/api/team/sample/')){
    res.setHeader('X-Kinetic-Sample-Evidence',edition==='station'?'station':'packaged')
    return await sampleRequest(req,res,path.slice('/api/team/sample/'.length))
   }
   if(path.startsWith('/api/team/')){
    if(edition!=='station')return json(404,{error:'Use the full station for team projects.'})
    return await teamRequest(req,res,path.slice('/api/team/'.length))
   }
   if(!allow())return json(429,{error:'Station rate limit'})
   const max=path==='/api/align'?38*1024*1024:4096
   let size=0
   const chunks:Buffer[]=[]
   for await(const chunk of req){size+=chunk.length;if(size>max)return json(413,{error:'Input too long'});chunks.push(chunk)}
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
   if(path==='/api/align'){
    const report=await align(body)
    return json(report.error?422:200,report)
   }
   if(path==='/api/task'){
    const {text}=Input.parse(body)
    const command=await interpret(text)
    return json(200,command)
   }
   if(path==='/api/voice'){
    const {task,status,lang}=Speech.parse(body)
    return json(200,await voice(task,status,lang))
   }
  }
  const asset=staticAsset(path)
  if(req.method==='GET'&&asset){
   const {file,type}=asset
   const data=await readFile('dist'+file).catch(()=>null)
   if(data&&file.endsWith('.mp4')&&req.headers.range){
    const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
    const start=Number(match?.[1]),end=match?.[2]?Math.min(Number(match[2]),data.length-1):data.length-1
    if(!match||start>end||start>=data.length){res.writeHead(416,{'Content-Range':'bytes */'+data.length});return res.end()}
    res.writeHead(206,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-start+1,'Content-Range':'bytes '+start+'-'+end+'/'+data.length})
    return res.end(data.subarray(start,end+1))
   }
   if(data){res.writeHead(200,{'Content-Type':type});return res.end(data)}
  }
  return json(404,{error:'Not found'})
 }catch(err){
  if(err instanceof z.ZodError||err instanceof SyntaxError)return json(400,{error:'Invalid request or model response'})
  const m=err instanceof Error?err.message:''
  return json(502,{error:/^(Sarvam |Local usage|No Sarvam)/.test(m)?m:'Service unavailable. Try again.'})
 }
})
const ws=new WebSocketServer({noServer:true,maxPayload:16384})
server.on('upgrade',(req,sock,head)=>{
 if(req.url!=='/api/speech'||!same(req)||!configured||ws.clients.size>=2||!allow()){sock.destroy();return}
 ws.handleUpgrade(req,sock,head,client=>{
  client.on('error',()=>client.close())
  try{
   const session=listen(event=>{
    if(client.readyState===1)client.send(JSON.stringify(event))
    if(event.type==='final'||event.type==='error')client.close()
   })
   client.on('message',(chunk,binary)=>{
    if(binary&&Buffer.isBuffer(chunk))session.push(chunk)
    else if(!binary&&chunk.toString()==='end')session.end()
    else client.close()
   })
   client.on('close',session.close)
  }catch{client.close(1013)}
 })
})
server.on('error',err=>{
 console.error((err as NodeJS.ErrnoException).code==='EADDRINUSE'?'Port '+port+' is in use. Close the other station or check the running address.':'Unable to start the local Kinetic station.')
 process.exitCode=1
})
server.listen(port,'127.0.0.1',()=>{
 const address='http://127.0.0.1:'+port+'/'
 console.log('Kinetic  '+address+'  |  Sarvam '+(configured?'configured':'offline'))
 if(process.platform==='darwin'&&process.argv.includes('--open'))execFile('/usr/bin/open',[address],err=>{
  if(err)console.error('Open '+address+' in your browser.')
 })
})

