import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {recording,signedStorage,dictate,readSmall,pollDub,startDub} from '../server/review-services.ts'
import {readTurn,numericSummary,analyze,checkSuggestion} from '../server/cowork.ts'
import {assess,trainEpisodes} from '../src/operatorRules.ts'
import {proposedDraft} from '../src/spokenDraft.ts'
import {asWave} from '../src/reviewAudio.ts'
import {decision,comparison} from '../src/reviewMetrics.ts'
import brief from '../operator/operator-ocr-sample.json'
import dict14 from '../operator/dictate14.json'
import dict20 from '../operator/dictate20.json'
import chats from '../operator/voice-tests.json'
import ur5 from '../operator/cowork-ur5.json'
import so101 from '../operator/cowork-so101.json'

const note=readFileSync('operator/samples/note20.wav')
const example=note.toString('base64')
const storage='https://saas-prod-studio-app.s3.amazonaws.com/file?X-Amz-Signature=temporary'
const key='local-fixture-only'

test('Real UR5 reviews preserve order, require prior evidence and keep uncertainty out of drafts',()=>{
 const blue=trainEpisodes.find(e=>e.id===14)!,red=trainEpisodes.find(e=>e.id===20)!
 const recovery='Place the blue cube in the storage box. Return the red cylinder to the storage box.'
 const draft=proposedDraft(chats[14].answer)!
 assert(assess(blue,draft,recovery).pass)
 assert(assess(blue,dict14.text,recovery).pass)
 assert(!assess(blue,draft,brief.text).pass)
 assert(assess(red,dict20.text,brief.text).pass)
 assert(!assess(red,dict20.text.replace('Place','Return'),brief.text).pass)
 assert.equal(proposedDraft(chats[20].answer),null)
 assert.equal(proposedDraft('Draft. Go. Please check the footage. More?'),null)
})
test('Dictate sends only canonical short PCM and strips provider metadata',async t=>{
 assert(recording(example).equals(note))
 const broken=Buffer.from(note);broken[22]=2
 for(const raw of [broken,asWave(new Uint8Array(31998)),asWave(new Uint8Array(480002))])
  assert.throws(()=>recording(Buffer.from(raw).toString('base64')))
 assert.throws(()=>recording(example+' '))
 t.mock.method(globalThis,'fetch',async (url:string,options:RequestInit)=>{
  assert.equal(url,'https://api.sarvam.ai/v2/dictate')
  const form=options.body as FormData
  assert.equal(form.get('language_code'),'en-IN')
  assert(note.equals(new Uint8Array(await (form.get('file') as Blob).arrayBuffer())))
  return Response.json({...dict20,request_id:'private'})
 })
 assert.deepEqual(await dictate(key,example,'en-IN'),dict20)
})
test('Storage only accepts expected signed origins and rejects oversized downloads',async()=>{
 assert.equal(signedStorage(storage).href,storage)
 assert.equal(signedStorage('https://abc.blob.core.windows.net/path?sig=one').hostname,'abc.blob.core.windows.net')
 for(const url of [storage.replace('https:','http:'),storage.replace('.com/','.com.example.org/'),storage.replace('https://','https://user@'),storage.split('?')[0],'https://example.org/a?sig=b'])
  assert.throws(()=>signedStorage(url))
 await assert.rejects(readSmall(new Response('more than allowed'),4))
 await assert.rejects(readSmall(new Response('unauthorized',{status:401}),32),/key/)
})
test('Studio disables voice cloning, never sends credentials to storage and awaits current exports',async t=>{
 let completed=false,caption=false,uploaded=false
 const studio=(data:unknown)=>Response.json({data})
 t.mock.method(globalThis,'fetch',async (u:URL|string,o:RequestInit)=>{
  const url=String(u)
  assert.equal(o.redirect,'error')
  if(url.startsWith(storage)){
   assert(!JSON.stringify(o.headers??{}).includes(key))
   if(o.method==='PUT'){uploaded=true;return new Response('')}
   return url.endsWith('srt')?new Response('00:00:00,000 --> 00:00:01,000\nहिंदी'):new Response(new Uint8Array(note))
  }
  assert.equal(new Headers(o.headers).get('api-subscription-key'),key)
  if(url.endsWith('/jobs')){
   assert.equal(JSON.parse(String(o.body)).voice_cloning,false)
   return studio({job_id:'test-job',upload_url:storage})
  }
  if(url.endsWith('/start')){assert(uploaded);return studio({})}
  if(url.endsWith('live-status'))return studio({status:completed?'completed':'queued',progress:4})
  return studio({exports:['srt','audio'].map(format=>({target_language:'hi-IN',export_type:format,status:'completed',is_stale:format==='srt'&&!caption,download_url:storage+format}))})
 })
 await assert.rejects(startDub(key,Buffer.alloc(320046),'hi-IN'))
 const {job}=await startDub(key,note,'hi-IN')
 assert.deepEqual(await pollDub(key,job,'hi-IN'),{progress:4})
 completed=true
 assert(!(await pollDub(key,job,'hi-IN')).media)
 caption=true
 const out=await pollDub(key,job,'hi-IN')
 assert.equal(out.media,example)
 assert.match(out.srt!,/हिंदी/)
})
test('Cowork cannot override the measured winner or compare different validation snapshots',()=>{
 assert.equal(decision(ur5.metrics).baseline,'curated')
 assert.equal(decision(so101.metrics).baseline,'all')
 assert.equal(decision(so101.metrics).inspect,5)
 const fit={models:{curated:{nmae:.1,channels:[{name:'private',nmae:.1}]},unfiltered:{nmae:.08,channels:[{name:'private',nmae:.08}]}},
  operator:{snapshot:'snapshot',decisions:[{action:'hold'}]},split:{validation:[42]},
  counts:{trainFrames:60,curatedFrames:42,validationFrames:30,validationEpisodes:1}}
 assert.equal(comparison(fit,fit).previous,.1)
 assert.equal(comparison(fit,{...fit,split:{validation:[0]}}).previous,null)
 assert.equal(comparison(fit,{...fit,operator:{...fit.operator,snapshot:'other'}}).previous,null)
 assert(!JSON.stringify(comparison(fit)).includes('private'))
 assert(!numericSummary.safeParse({...ur5.metrics,prompt:'untrusted'}).success)
 assert(!numericSummary.safeParse({...ur5.metrics,changes:[{axis:32,delta:1}]}).success)
})
test('Only complete text from Cowork is returned, and sessions receive numeric evidence',async t=>{
 const chunk='data: {"type":"text-delta","delta":"Inspect action 0."}\n'
 const done='data: {"type":"finish"}\ndata: [DONE]\n'
 assert.throws(()=>readTurn(chunk))
 assert.throws(()=>readTurn(chunk+'data: {"type":"error"}\n'+done))
 assert.equal(readTurn(chunk+done),'Inspect action 0.')
 t.mock.method(globalThis,'fetch',async (u:string,o:RequestInit)=>{
  const request=JSON.parse(String(o.body))
  if(u.endsWith('/conversations'))return Response.json({id:'session'})
  assert.deepEqual(JSON.parse(request.message.parts[0].text),{...ur5.metrics,...decision(ur5.metrics),axis_index:0})
  return new Response(chunk+done)
 })
 await assert.rejects(analyze(key,'../other',ur5.metrics))
 assert.deepEqual(await analyze(key,'local-agent',ur5.metrics),{text:'Inspect action 0.'})
})

test('A zero channel is valid, and contradictory Cowork answers cannot replace evidence',()=>{
 for(const report of [ur5,so101])assert.equal(checkSuggestion(report.result.text,report.metrics),report.result.text)
 for(const claim of ['No axis index was supplied. Inspect axis 0.','Channel 31 is higher.','All wins.','The axis was not provided.'])
  assert.throws(()=>checkSuggestion(claim,ur5.metrics),/conflicts/)
 assert.throws(()=>checkSuggestion('Curated wins.',so101.metrics),/conflicts/)
})
