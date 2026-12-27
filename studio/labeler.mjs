// Launch only the trusted bundled Kinetic CLI alongside this file. Its own
// gateway meters actual usage. This second, non-refundable reservation ledger
// also charges *attempts*, including retries, before fetch can start.
import {readFileSync, writeFileSync, renameSync} from 'node:fs'

const routes = new Map([
  ['clef', ['systemone', 45]],
  ['sarvam-prism', ['systemone', 9]],
  ['sarvam-105b', ['chat/completions', 50]],
  ['sarvam-105b-conversations', ['chat/completions', 25]],
  ['embeddinggemma-2', ['embeddings', 25]]
])
const {key, calls, milli, extended} = JSON.parse(readFileSync(0,'utf8'))
if (!Number.isInteger(calls) || calls <= 0 || calls > (extended === true ? 288 : 96) ||
    !Number.isInteger(milli) || milli <= 0 || milli > (extended === true ? 10000 : 3000) ||
    typeof key !== 'string' || !/^[!-~]{1,1024}$/.test(key)) throw Error('Missing server authorization')
const receipt = {calls:0, reserved:0, limit:false, status:0, byModel:{}, succeeded:0}
function checkpoint() {
  writeFileSync('counts.tmp',JSON.stringify({byModel:receipt.byModel,succeeded:receipt.succeeded}),{mode:0o600})
  renameSync('counts.tmp','counts.json')
}
process.on('exit', () => writeFileSync('attempts.json',JSON.stringify(receipt),{mode:0o600,flag:'wx'}))

const request = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body)
  const route = routes.get(body.model)
  if (!route || url !== 'https://api.sarvam.ai/v2/'+route[0] || init.method !== 'POST' ||
      init.redirect !== 'error' || init.body.length > 540000) throw Error('Unsupported request')
  if (body.model === 'clef') {
    if (!Array.isArray(body.images) || body.images.length < 1 || body.images.length > 2 ||
        !body.images.every(image => typeof image==='string' && /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(image)))
      throw Error('Expected cropped JPEGs')
  } else if ('images' in body) throw Error('Unsupported image request')
  if (receipt.calls >= calls || receipt.reserved + route[1] > milli) {
    receipt.limit = true
    throw Error('Managed allowance reached')
  }
  receipt.calls++
  receipt.reserved += route[1]
  const response = await request(url, {
    method:'POST', body:init.body, redirect:'error', signal:init.signal,
    headers:{'api-subscription-key':key,'content-type':'application/json'}
  })
  if (!response.ok) receipt.status = response.status
  else {
    receipt.byModel[body.model]=(receipt.byModel[body.model]||0)+1
    receipt.succeeded++
    checkpoint()
  }
  return response
}
// The CLI reads then deletes this placeholder. The actual credential never
// appears in process arguments, the environment inherited by FFmpeg or files.
process.env.SARVAM_API_KEY = 'managed'
await import('./label.mjs')
