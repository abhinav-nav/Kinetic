import {languages} from '../src/operatorLanguages.ts'

const supported = new Set(languages.map(l => l.code))
const attempts: {at:number, units:number}[] = []
let active = 0

/** Per-process burst control. The HTTP service owns authorization and durable quotas. */
function reserve(units:number) {
 const now = performance.now()
 while (attempts.length && attempts[0].at <= now - 60_000) attempts.shift()
 if (active >= 2 || attempts.length >= 12 || attempts.reduce((n, item) => n + item.units, units) > 2000)
  throw Error('Translation limit reached. Try again in a minute.')
 attempts.push({at:now, units})
 active++
}

function validText(value:unknown, max:number):value is string {
 // Keep script joiners U+200C and U+200D used by Indic orthographies.
 return typeof value === 'string' && value.length <= max && /\p{L}/u.test(value)
  && !/[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(value)
}

async function readTranslation(response:Response, language:string):Promise<string> {
 const limit = 8192
 if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
  await response.body?.cancel()
  throw Error()
 }
 const bytes = new Uint8Array(limit)
 const body = response.body.getReader()
 let size = 0
 try {
  while (true) {
   const {done,value} = await body.read()
   if (done) break
   if (size + value.length > limit) throw Error()
   bytes.set(value, size)
   size += value.length
  }
 } finally {
  await body.cancel()
 }
 const data:unknown = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)))
 if (!data || typeof data !== 'object' || !('translated_text' in data)
  || !validText(data.translated_text, 640) || !/[a-z]/i.test(data.translated_text)
  || ('source_language_code' in data && data.source_language_code !== language)
  || ('target_language_code' in data && data.target_language_code !== 'en-IN')) throw Error()
 return data.translated_text.trim()
}

/** One explicit translation. No cache, retries, language inference or semantic approval. */
export async function translateCorrection(input:{language:string,text:string},key:string):Promise<string> {
 if (!input || !supported.has(input.language) || !validText(input.text,240))
  throw Error('Choose a supported language and enter a correction of up to 240 characters.')
 const {language,text} = input
 if (language === 'en-IN') return text
 if (typeof key !== 'string' || !/^[!-~]{1,1024}$/.test(key)) throw Error('Translation is not configured.')
 reserve(text.length)
 try {
  const reply = await fetch('https://api.sarvam.ai/translate',{
   method:'POST', redirect:'error', cache:'no-store', credentials:'omit',
   signal:AbortSignal.timeout(12_000),
   headers:{'api-subscription-key':key, 'content-type':'application/json'},
   body:JSON.stringify({model:'mayura:v1', input:text, source_language_code:language,
    target_language_code:'en-IN', mode:'formal'})
  })
  const translation = await readTranslation(reply,language)
  if (key.length >= 8 && translation.includes(key)) throw Error()
  return translation
 } catch {
  // Provider errors and their bodies can contain submitted text or request details.
  throw Error('Translation unavailable. Review the original correction or try again later.')
 } finally {
  active--
 }
}
