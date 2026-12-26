import {z} from 'zod'
import type {Pack} from './field.ts'
import {digest} from './fileDigest.ts'

const sha=z.string().regex(/^[0-9a-f]{64}$/)
const input=z.tuple([z.enum(['metadata','telemetry','video']),z.number().int().positive(),sha])
const receipt=z.strictObject({
 version:z.literal('kinetic.local.v1'),inputs:z.array(input).min(4).max(4096),
 csvSha256:sha,layoutSha256:sha,clipsSha256:sha
})
export type LocalSource=z.infer<typeof receipt>
const invalid=()=>{throw Error('The local source record does not match the samples or camera index. Recheck the original snapshot with field.py --verify.')}

export function validateSource(p:Pack){
 if(p.repo==='local'||p.local!==undefined){
  if(p.repo!=='local'||p.license!=='NOASSERTION'||!sha.safeParse(p.revision).success||!receipt.safeParse(p.local).success)invalid()
 }else if(typeof p.repo!=='string'||!/^[\w.-]+\/[\w.-]+$/.test(p.repo)||p.repo.split('/').some(k=>k==='.'||k==='..')||
  typeof p.revision!=='string'||!/^[a-f0-9]{40}$/.test(p.revision))throw Error('Check the field manifest dataset and commit revision.')
}

// Use the same positional arrays as the converter. Use big-endian IEEE-754 so
// integral and fractional rates serialize identically in Python and JS.
function checks(p:Pack):[string,string][]{
 const r=p.local!
 const inputs=r.inputs.map(x=>x[0])
 const originals=new Set(p.episodes.flatMap(e=>e.cameras.map(c=>c.original)))
 const n=(kind:typeof inputs[number])=>inputs.filter(k=>k===kind).length
 if(n('metadata')<2||!n('telemetry')||n('video')!==originals.size||
  !/^m+t+v+$/.test(inputs.map(s=>s[0]).join(''))||
  p.episodes.some(e=>!Number.isInteger(e.id)||e.id<0||e.id>2147483647))invalid()
 const buffer=new ArrayBuffer(8)
 new DataView(buffer).setFloat64(0,p.fps,false)
 const rate=Array.from(new Uint8Array(buffer),v=>v.toString(16).padStart(2,'0')).join('')
 const layout=[p.format,p.robot,rate,p.frames,p.actions,p.states,p.cameras,p.episodes.map(e=>
  [e.id,e.frames,e.task,e.source,e.part,e.cameras.map(c=>[c.original,c.first])])]
 const clips=p.episodes.flatMap(e=>e.cameras.map(c=>[c.file,c.sha256,c.repeats]))
 return [
  [JSON.stringify([r.version,r.inputs,r.csvSha256,r.layoutSha256]),p.revision],
  [p.csv,r.csvSha256],[JSON.stringify(layout),r.layoutSha256],[JSON.stringify(clips),r.clipsSha256]
 ]
}
export async function verifyLocalSource(p:Pack){
 if(!p.local)return
 for(const [text,expected] of checks(p)){
  if(await digest(new TextEncoder().encode(text).buffer)!==expected)invalid()
 }
}
export function verifyLocalSourceSync(p:Pack,hash:(text:string)=>string){
 if(!p.local)return
 for(const [text,expected] of checks(p))if(hash(text)!==expected)invalid()
}
