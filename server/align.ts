import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {z} from 'zod'
const run=promisify(execFile)
const request=z.strictObject({
  evidence:z.string().max(33554432),csv:z.string().min(32).max(2000000),
  fps:z.number().min(1).max(5000),episode:z.number().int().nonnegative().safe(),
  anchors:z.array(z.strictObject({kinetic_ms:z.number(),recorder_ms:z.number()})).min(3).max(100),
  simulation:z.boolean(),consent:z.literal(true)
})
const script='scripts/robotics/align.py'
let busy=false
export async function align(body:unknown){
 const d=request.parse(body)
 if(busy)return {error:'Alignment in progress. Try again in a moment.'}
 if(!/^index,episode_index,frame_index,timestamp\r?\n[\d+.,Ee\r\n-]+$/.test(d.csv))return {error:'Expected a four-column frame index with numeric rows only.'}
 busy=true
 let dir:string|undefined
 try{
  dir=await mkdtemp(join(tmpdir(),'kinetic-align-'))
  const source=join(dir,'index.csv'),evidence=join(dir,'take.json'),clock=join(dir,'anchors.json'),dest=join(dir,'result.json')
  await writeFile(source,d.csv,{mode:0o600})
  await writeFile(evidence,d.evidence,{mode:0o600})
  const args=[script,'--source',source,'--evidence',evidence,'--episode',String(d.episode),'--consent']
  // Only the packaged CLI, isolated inputs and a minimal environment are allowed.
  const options={timeout:35000,maxBuffer:1024*1024,env:{PATH:process.env.PATH,PYTHONDONTWRITEBYTECODE:'1'},encoding:'utf8' as const}
  const {stdout}=await run('python3',[...args,'--inspect'],options)
  const fingerprint=JSON.parse(stdout)
  await writeFile(clock,JSON.stringify({...fingerprint,fps:d.fps,anchors:d.anchors}),{mode:0o600})
  await run('python3',[...args,'--clock',clock,'--out',dest,...(d.simulation?['--simulation']:[])],options)
  const alignment=JSON.parse(await readFile(dest,'utf8'))
  return {alignment}
 }catch(e){
  let message='Alignment unavailable. Check Python 3.10+ and Node installation.'
  try{const problem=JSON.parse((e as {stderr:string}).stderr);if(typeof problem.error==='string')message=problem.error.slice(0,220)}catch{}
  return {error:message}
 }finally{
  busy=false
  if(dir)await rm(dir,{recursive:true,force:true})
 }
}
