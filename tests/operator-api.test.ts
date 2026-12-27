import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import operator from '../server/operator-api.ts'

test('operator service rejects cross-site writes and missing keys, protects validation and never leaks secrets',async t=>{
 const http=createServer(operator)
 http.listen(0,'127.0.0.1')
 await once(http,'listening')
 t.after(()=>{http.close()})
 const address=http.address()
 if(typeof address!=='object'||!address)throw Error('No address')
 const host='127.0.0.1:'+address.port,url='http://'+host+'/api/operator'
 const headers={origin:'https://'+host,'x-kinetic':'1','content-type':'application/json',authorization:'Bearer authenticated-example'}
 const send=(body:object,changes:Record<string,string>={})=>fetch(url,{method:'POST',headers:{...headers,...changes},body:JSON.stringify(body)})
 assert.equal((await (await fetch(url)).json() as any).languages.length,11)
 const payload={kind:'translate',language:'en-IN',text:'Place the blue cube in the box.'}
 for(const changes of [{origin:'https://example.com'},{'x-kinetic':'no'},{'sec-fetch-site':'cross-site'}] as Record<string,string>[]){
  assert.equal((await send(payload,changes)).status,403)
 }
 assert.equal((await send(payload,{authorization:''})).status,401)
 assert.equal((await send({...payload,extra:1})).status,422)
 assert.equal((await send({kind:'document',filename:'../bad.pdf',data:'AAAA'})).status,400)
 assert.equal((await send({kind:'recheck',episode:5,instruction:payload.text})).status,422)
 const r=await send(payload)
 assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store')
 assert.deepEqual(await r.json(),{text:payload.text})
})
