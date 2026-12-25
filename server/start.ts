import http from 'node:http'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'
import {WebSocketServer} from 'ws'
import {z} from 'zod'
import {configured,usage,budget,listen,parse,gloss,voice} from './sarvam.ts'
import {mentioned} from '../src/domain.ts'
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
  if(req.method==='GET'&&path==='/api/status')return json(200,{configured,usage:usage(),budget})
  if(req.method==='POST'&&path.startsWith('/api/')){
   if(!same(req)||req.headers['content-type']!=='application/json')return json(403,{error:'Use the local application'})
   if(!allow())return json(429,{error:'Station rate limit'})
   let raw=''
   for await(const chunk of req){raw+=chunk;if(raw.length>4096)return json(413,{error:'Input too long'})}
   const body=JSON.parse(raw)
   if(path==='/api/task'){
    const {text}=Input.parse(body)
    const command=await parse(text)
    if(command.task){
     try{
      const translated=await gloss(text), ids=mentioned(translated)
      if(ids.length===2&&ids.includes(command.task.object)&&ids.includes(command.task.bin))command.gloss=translated
      else command.warning='Translation uncertain. Verify the original command.'
     }catch{command.warning='Translation unavailable. Check the original.'}
    }
    return json(200,command)
   }
   if(path==='/api/voice'){
    const {task,status,lang}=Speech.parse(body)
    return json(200,await voice(task,status,lang))
   }
  }
  if(req.method==='GET'&&/^\/(?:assets\/[\w.-]+|index\.html|bench\.json|mic\.js|favicon\.svg|bench\.(?:html|js))?$/.test(path)){
   const file=path==='/'?'/index.html':path
   const mime:Record<string,string>={'.mp4':'video/mp4','.css':'text/css','.js':'text/javascript','.html':'text/html','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'}
   const data=await readFile('dist'+file).catch(()=>null)
   if(data&&file.endsWith('.mp4')&&req.headers.range){
    const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
    const start=Number(match?.[1]),end=match?.[2]?Math.min(Number(match[2]),data.length-1):data.length-1
    if(!match||start>end||start>=data.length){res.writeHead(416,{'Content-Range':'bytes */'+data.length});return res.end()}
    res.writeHead(206,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-start+1,'Content-Range':'bytes '+start+'-'+end+'/'+data.length})
    return res.end(data.subarray(start,end+1))
   }
   if(data){res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});return res.end(data)}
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
server.listen(port,'127.0.0.1',()=>console.log('Kinetic  http://127.0.0.1:'+port+'  |  Sarvam '+(configured?'configured':'offline')))

