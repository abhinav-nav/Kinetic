import {test, type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {languages,exampleTranslation} from '../src/operatorLanguages.ts'
import {translateCorrection} from '../server/operator-language.ts'

const demo = {language:'hi-IN', text:languages[1].example}
const fake = 'offline-mock-credential'
const translation = 'First, put the red cylinder and then the blue cube in the storage box.'

function mockFetch(t:TestContext, fn:typeof fetch) {
 return t.mock.method(globalThis,'fetch',fn)
}

test('11 literal examples retain the object sequence and target without matching edits',()=>{
 assert.deepEqual(languages.map(l => l.code).sort(),['bn-IN','en-IN','gu-IN','hi-IN','kn-IN','ml-IN','mr-IN','od-IN','pa-IN','ta-IN','te-IN'])
 for (const {code,example,native} of languages) {
  if (code !== 'en-IN') {
   assert.match(native,/[^\x00-\x7f]/)
   assert.match(example,/[^\x00-\x7f]/)
  }
  const result = exampleTranslation(code,example)
  assert.match(result!,/^(?:First, )?(?:place|put) the red cylinder,? and then the blue cube in(?:to)? the storage box\.$/i)
  assert.equal(exampleTranslation(code,example+' '),null)
  assert.equal(exampleTranslation(code,example.slice(0,-1)),null)
  assert.equal(exampleTranslation(code,demo.text+' changed'),null)
  assert.equal(exampleTranslation(code === 'hi-IN' ? 'ta-IN' : 'hi-IN',example),null)
 }
 assert.equal(exampleTranslation('__proto__',demo.text),null)
})

test('English is a local pass-through and invalid corrections never use the network',async t=>{
 const send = mockFetch(t,async()=>{throw Error()})
 const custom = 'Put the cube back on the mat.'
 assert.equal(await translateCorrection({language:'en-IN',text:custom},''),custom)
 for (const text of ['',' ','0','\ninvalid','a\u202etest','a\ud800','a'.repeat(241)])
  await assert.rejects(translateCorrection({...demo,text},fake),/correction/)
 await assert.rejects(translateCorrection({...demo,language:'auto'},fake),/language/)
 for (const key of ['',' ',fake+'\r\nother'])
  await assert.rejects(translateCorrection(demo,key),/configured/)
 assert.equal(send.mock.callCount(),0)
})

test('the explicit live path sends one fixed Mayura request with only the supplied text',async t=>{
 const send = mockFetch(t,async()=>Response.json({
  request_id:'ignored',translated_text:translation,source_language_code:'hi-IN'
 }))
 const correction = {...demo,metadata:'private recording info'}
 assert.equal(await translateCorrection(correction,fake),translation)
 assert.equal(send.mock.callCount(),1)
 const [url, init] = send.mock.calls[0].arguments
 assert.equal(url,'https://api.sarvam.ai/translate')
 assert.equal(init?.method,'POST')
 assert.equal(init?.redirect,'error')
 assert.equal(init?.credentials,'omit')
 assert.equal(init?.cache,'no-store')
 assert.ok(init?.signal instanceof AbortSignal)
 assert.equal(new Headers(init.headers).get('api-subscription-key'),fake)
 assert.deepEqual(JSON.parse(String(init.body)),{
  model:'mayura:v1',mode:'formal',input:demo.text,source_language_code:'hi-IN',target_language_code:'en-IN'
 })
})

test('provider failures, mismatched language, oversize or tainted replies cannot be used',async t=>{
 const replies = [
  ()=>new Response(fake,{status:403}), ()=>new Response('not JSON'),
  ()=>Response.json({translated_text:translation,source_language_code:'ta-IN'}),
  ()=>Response.json({translated_text:translation,target_language_code:'hi-IN'}),
  ()=>Response.json({translated_text:demo.text}), ()=>Response.json({translated_text:fake}),
  ()=>Response.json({translated_text:'a'.repeat(641)}),
  ()=>Response.json({translated_text:translation,ignored:'x'.repeat(8192)}),
  ()=>{throw Error(fake)}
 ]
 const send = mockFetch(t,async()=>replies.shift()!())
 const count = replies.length
 for(let i=0;i<count;i++) {
  await assert.rejects(translateCorrection(demo,fake),{
   message:'Translation unavailable. Review the original correction or try again later.'
  })
 }
 assert.equal(send.mock.callCount(),count)
})

test('concurrent work and attempts are bounded, including failed requests, and limits expire',async t=>{
 let now=performance.now()+61_000
 t.mock.method(performance,'now',()=>now)
 let finish:()=>void
 const blocked = new Promise<void>(resolve=>{finish=resolve})
 const send = mockFetch(t,async()=>{await blocked; return Response.json({translated_text:translation})})
 const first=translateCorrection(demo,fake),second=translateCorrection(demo,fake)
 await assert.rejects(translateCorrection(demo,fake),/limit reached/)
 finish!()
 await Promise.all([first,second])
 for (let n=0;n<10;n++) await translateCorrection(demo,fake)
 await assert.rejects(translateCorrection(demo,fake),/limit reached/)
 assert.equal(send.mock.callCount(),12)
 now+=60_001
 const long={...demo,text:'क'.repeat(240)}
 for (let n=0;n<8;n++) await translateCorrection(long,fake)
 await assert.rejects(translateCorrection(long,fake),/limit reached/)
 assert.equal(send.mock.callCount(),20)
})

// Explicit paid reproducibility check. Changing server behavior should fail this
// comparison rather than silently replacing an operator's saved reference.
test('opt-in Mayura replay of the ten published samples',{
 skip:process.env.KINETIC_VERIFY_OPERATOR_LANGUAGES !== '1'
},async t=>{
 const key=process.env.SARVAM_API_KEY?.trim()
 assert.ok(key,'Set a server-side Sarvam credential for the live check')
 const samples=languages.filter(l=>l.code!=='en-IN')
 assert.ok(samples.reduce((sum,l)=>sum+l.example.length,0)<=800)
 const clock=performance.now()+180_000
 t.mock.method(performance,'now',()=>clock)
 for(const l of samples) {
  const current=await translateCorrection({language:l.code,text:l.example},key)
  assert.ok(current===exampleTranslation(l.code,l.example),'Check updated Mayura phrasing for '+l.code)
 }
})
