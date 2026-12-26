// Standalone public process. Only the exact build inventory is routable.
// No station modules, database, credentials, workspace, upload or inference handlers.
import http from 'node:http'
import {createReadStream,readFileSync,lstatSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {pipeline} from 'node:stream'

const port=Number(process.env.PORT??8080)
const host=process.argv.includes('--local')?'127.0.0.1':process.env.HOST||'0.0.0.0'
if(!Number.isInteger(port)||port<0||port>65535)throw Error('Invalid PORT')
const root=fileURLToPath(new URL('./site/',import.meta.url))
const inventory=JSON.parse(readFileSync(new URL('./inventory.json',import.meta.url),'utf8'))
const assets=new Map()
const types={zip:'application/zip',html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',json:'application/json',woff2:'font/woff2',mp4:'video/mp4',svg:'image/svg+xml'}
const fingerprint=b=>createHash('sha256').update(b).digest('hex')
for(const [name,digest] of Object.entries(inventory)){
 if(!/^(?:index\.html|favicon\.svg|assets\/Kinetic-labeler\.zip|assets\/[\w-]+\.(?:js|css|woff2|json|mp4))$/.test(name))throw Error('Invalid asset name')
 const file=root+name
 if(!lstatSync(file).isFile())throw Error('Invalid asset file')
 const bytes=readFileSync(file)
 if(fingerprint(bytes)!==digest)throw Error('Asset differs from inventory: '+name)
 const ext=name.split('.').at(-1)
 const zipped=bytes.length>1024&&['css','js','html','json'].includes(ext)?gzipSync(bytes,{level:5}):null
 assets.set('/'+name,{file,mime:types[ext],size:bytes.length,id:'"'+digest+'"',zipped,
  zipId:zipped?'"'+fingerprint(zipped)+'"':null,video:ext==='mp4',hashed:/-[\w-]{8}\.(js|css|woff2)$/.test(name)})
}
if(!assets.has('/index.html'))throw Error('Missing home page')
const server=http.createServer({requestTimeout:15000,headersTimeout:10000},(req,res)=>{
 const path=(req.url||'').split('?')[0]
 const head=req.method==='HEAD'
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()')
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'; form-action 'none'; object-src 'none'; base-uri 'none'")
 res.setHeader('Cache-Control','no-store')
 const end=(status,body='')=>{res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Content-Length':Buffer.byteLength(body)});res.end(head?'':body)}
 if(req.method!=='GET'&&!head){
  res.setHeader('Allow','GET, HEAD');res.setHeader('Connection','close')
  return end(405,'Read-only service')
 }
 if(path==='/healthz')return end(200,'ok')
 const item=assets.get(path==='/'?'/index.html':path)
 if(!item)return end(404,'Not found')
 const gzip=item.zipped&&/(?:^|,\s*)gzip\s*(?:,|$)/i.test(req.headers['accept-encoding']||'')
 const tag=gzip?item.zipId:item.id
 res.setHeader('Content-Type',item.mime)
 if(item.mime==='application/zip')res.setHeader('Content-Disposition','attachment; filename="Kinetic-labeler.zip"')
 res.setHeader('ETag',tag)
 res.setHeader('Cache-Control',item.hashed?'public, max-age=31536000, immutable':'public, max-age=0, must-revalidate')
 if(item.zipped)res.setHeader('Vary','Accept-Encoding')
 if(item.video)res.setHeader('Accept-Ranges','bytes')
 if((req.headers['if-none-match']||'').split(/,\s*/).some(id=>id===tag||id==='*')){
  res.writeHead(304);res.end();return
 }
 if(gzip){
  res.writeHead(200,{'Content-Encoding':'gzip','Content-Length':item.zipped.length})
  res.end(head?undefined:item.zipped);return
 }
 let start=0,stop=item.size-1,status=200
 const range=req.headers.range
 if(item.video&&range&&(!req.headers['if-range']||req.headers['if-range']===tag)){
  const match=/^bytes=(\d*)-(\d*)$/.exec(range)
  if(match?.[1]){start=Number(match[1]);if(match[2])stop=Math.min(stop,Number(match[2]))}
  else if(match?.[2])start=Math.max(0,item.size-Number(match[2]))
  if(!match||(!match[1]&&!match[2])||start>stop){
   res.setHeader('Content-Range','bytes */'+item.size)
   res.setHeader('Cache-Control','no-store')
   return end(416)
  }
  status=206
  res.setHeader('Content-Range','bytes '+start+'-'+stop+'/'+item.size)
 }
 res.writeHead(status,{'Content-Length':stop-start+1})
 if(head){res.end();return}
 pipeline(createReadStream(item.file,{start,end:stop}),res,err=>{if(err)res.destroy()})
})
server.maxHeadersCount=80
server.keepAliveTimeout=5000
server.listen(port,host,()=>console.log('Kinetic public reviewer on '+server.address().port+' · '+assets.size+' verified assets'))
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>server.close())
