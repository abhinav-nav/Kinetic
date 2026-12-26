/** Offline clip audit. No gateway, secrets, network I/O or embedded media. */
import {spawn,execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFile,realpath,stat,writeFile} from 'node:fs/promises'
import {dirname,extname,resolve,isAbsolute} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs,promisify} from 'node:util'
import {ImageData as NativeImageData} from '@napi-rs/canvas'
import {z} from 'zod'
import {calibrationSchema,rectify} from '../../src/calibration.ts'
import {bins,homes,tracker,evaluate,policy,finalFrame,type Sample} from '../../src/engine.ts'
import {registerBackground,summarizeRegistration,type Registration} from '../../src/registration.ts'
import {continuity} from '../../src/continuity.ts'

if(typeof ImageData==='undefined'){
  Object.defineProperty(globalThis,'ImageData',{value:NativeImageData,configurable:true})
}
const labels=['ready','block','bin','review'] as const
type Label=typeof labels[number]
const videoPath=z.string().min(1).max(1024).refine(s=>
  !isAbsolute(s)&&!s.includes(':')&&!s.includes('\\')&&!/[\x00-\x1F]/.test(s)&&/\.(mov|mp4|m4v|mkv|webm)$/i.test(s),
  'Use a relative path to a local MP4, MOV, M4V, MKV or WebM file.')
const clipSchema=z.strictObject({
  id:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/),
  file:videoPath,
  task:z.strictObject({object:z.enum(['red','green']),bin:z.enum(['blue','gold'])}),
  calibration:calibrationSchema.optional(),
  startMs:z.number().int().min(0).max(86400000).default(0),
  durationMs:z.number().int().min(400).max(policy.timeout).default(policy.timeout),
  expected:z.enum(labels).optional(),
  eventMs:z.number().int().min(0).max(policy.timeout).optional(),
}).superRefine((v,ctx)=>{
  if(v.eventMs!==undefined&&(!['block','bin'].includes(v.expected??'')||v.eventMs>=v.durationMs)){
    ctx.addIssue({code:'custom',path:['eventMs'],message:'Mark a block or bin error inside the analyzed window.'})
  }
})
export const manifestSchema=z.strictObject({
  version:z.literal(1),
  clips:z.array(clipSchema).min(1).max(40),
}).superRefine(({clips},ctx)=>{
  const ids=new Set<string>()
  for(const [i,c] of clips.entries()){
    if(ids.has(c.id))ctx.addIssue({code:'custom',path:['clips',i,'id'],message:'Duplicate clip ID.'})
    ids.add(c.id)
  }
})
type Clip=z.infer<typeof clipSchema>
const width=640,height=360,frameBytes=width*height*4
const maxFrames=164
const env={PATH:process.env.PATH,LC_ALL:'C'}
const run=promisify(execFile)
class ClipError extends Error{}
async function decoderVersion(){
  try{
    const versions=await Promise.all(['ffmpeg','ffprobe'].map(async binary=>{
      const {stdout}=await run(binary,['-version'],{env,timeout:4000,maxBuffer:65536})
      const version=stdout.match(/version\s+(\S+)/)?.[1]
      if(!version||Number(version.split('.')[0])<6)throw Error()
      return version
    }))
    return {ffmpeg:versions[0],ffprobe:versions[1]}
  }catch{throw Error('FFmpeg 6+ and ffprobe must be on PATH.')}
}

async function probe(file:string,format:string){
  const info=await stat(file).catch(()=>null)
  if(!info?.isFile()||!info.size)throw new ClipError('Missing or empty local video.')
  if(info.size>1024**3)throw new ClipError('Clip exceeds the 1 GiB input limit.')
  let video,duration
  try{
    const {stdout}=await run('ffprobe',['-v','error','-threads','1','-protocol_whitelist','file',
      '-f',format,'-select_streams','V:0','-show_entries','stream=width,height,duration,sample_aspect_ratio,codec_name:format=duration',
      '-of','json',file],{env,timeout:8000,killSignal:'SIGKILL',maxBuffer:65536})
    const parsed=JSON.parse(stdout)
    video=parsed.streams?.[0]
    duration=Number(video?.duration??parsed.format?.duration)
  }catch{throw new ClipError('Cannot inspect container. Check codec and file integrity.')}
  if(!video)throw new ClipError('No video track.')
  if(!Number.isSafeInteger(video.width)||!Number.isSafeInteger(video.height)||Math.min(video.width,video.height)<64||
    Math.max(video.width,video.height)>4096||video.width*video.height>4096*2160){
    throw new ClipError('Unsupported frame size. Use square pixels and at most 4096 × 2160.')
  }
  if(video.sample_aspect_ratio&&!['0:1','1:1','N/A'].includes(video.sample_aspect_ratio)){
    throw new ClipError('Convert anamorphic footage to square pixels before calibration.')
  }
  return {width:video.width as number,height:video.height as number,codec:String(video.codec_name),
    durationMs:Number.isFinite(duration)&&duration>0?Math.round(duration*1000):null}
}

/** Preserve real sample gaps. The fps filter would hide a stall by duplicating frames. */
const vf=[
  'settb=expr=1/1000000','setpts=PTS-STARTPTS',
  "select='isnan(prev_selected_t)+gte(t-prev_selected_t,0.074999)'",
  "crop=w='min(iw,ih*16/9)':h='min(ih,iw*9/16)':exact=1",
  'scale=640:360:flags=bilinear','setsar=1','format=rgba'
].join(',')

async function decode(file:string,format:string,clip:Clip){
  const args=['-nostdin','-v','error','-nostats','-xerror','-protocol_whitelist','file','-filter_threads','1','-threads','1',
    '-ss',String(clip.startMs/1000),'-t',String(clip.durationMs/1000),'-f',format,'-i',file,
    '-an','-sn','-dn','-map','0:V:0','-vf',vf,'-fps_mode','passthrough','-enc_time_base','1/1000000',
    '-stats_mux_pre','pipe:2','-stats_mux_pre_fmt','{n} {pts} {tb}','-frames:v',String(maxFrames),
    '-threads:v','1','-f','rawvideo','-pix_fmt','rgba','pipe:1']
  const child=spawn('ffmpeg',args,{env,stdio:['ignore','pipe','pipe'],timeout:30000,killSignal:'SIGKILL'})
  const track=tracker(width,height)
  const samples:Sample[]=[]
  const offsets:(Registration|null)[]=[]
  let reference:ReturnType<typeof registerBackground>|undefined
  const data=new Uint8ClampedArray(frameBytes)
  const digest=createHash('sha256')
  let cursor=0,times='',overflow=false
  const closed=new Promise<number|null>(done=>{
    child.once('error',()=>done(null))
    child.once('close',code=>done(code))
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data',(chunk:string)=>{
    if(times.length+chunk.length>16384){overflow=true;child.kill('SIGKILL')}
    else times+=chunk
  })
  try{
    for await(const bytes of child.stdout){
      let from=0
      while(from<bytes.length){
        const size=Math.min(frameBytes-cursor,bytes.length-from)
        data.set(bytes.subarray(from,from+size),cursor)
        from+=size;cursor+=size
        if(cursor===frameBytes){
          const pixels={width,height,data}
          const image=clip.calibration?rectify(pixels,clip.calibration):pixels
          digest.update(image.data)
          samples.push(track(image,0))
          if(!reference){reference=registerBackground(image);offsets.push(null)}
          else offsets.push(reference.measure(image))
          cursor=0
        }
      }
    }
  }catch{
    child.kill('SIGKILL');await closed
    throw new ClipError('Could not process video frames.')
  }
  const code=await closed
  if(overflow||code!==0)throw new ClipError('Decoder failed or timed out. Use a valid clip and FFmpeg 6+.')
  if(!samples.length||samples.length>=maxFrames||cursor!==0)throw new ClipError('Empty, truncated or excessive frame stream.')
  // Any unexpected stderr line is a decoder error. Never use partial output.
  const pts=times.trim().split(/\r?\n/)
  if(pts.length!==samples.length)throw new ClipError('Decode errors or incomplete timestamps.')
  for(const [i,s] of samples.entries()){
    const parts=pts[i].match(/^(\d+) (\d+) 1\/1000000$/)
    if(!parts||Number(parts[1])!==i)throw new ClipError('Invalid presentation timestamp metadata.')
    s.t=Math.round(Number(parts[2])/1000)
    if((i===0?s.t!==0:s.t<=samples[i-1].t)||s.t>clip.durationMs)throw new ClipError('Invalid media clock.')
  }
  digest.update(times)
  const registration=summarizeRegistration(reference!.landmarks,samples.map((sample,i)=>({sample,background:offsets[i]})))
  return {samples,offsets,registration,pixelTimelineSha256:digest.digest('hex')}
}

async function inspect(root:string,clip:Clip,tracks:boolean){
  const file=await realpath(resolve(root,clip.file)).catch(()=>null)
  if(!file||!videoPath.safeParse(file.split('/').at(-1)).success)throw new ClipError('Expected a local video file.')
  const format=/^\.(webm|mkv)$/i.test(extname(file))?'matroska':'mov'
  const input=await probe(file,format)
  if(input.durationMs!==null&&clip.startMs>=input.durationMs)throw new ClipError('Start is beyond the video.')
  const {samples,offsets,registration,pixelTimelineSha256}=await decode(file,format,clip)
  const last=samples[samples.length-1]
  if(clip.eventMs!==undefined&&clip.eventMs>last.t)throw new ClipError('Event label falls after the last sample.')
  const result=evaluate(samples,clip.task,true)
  if(result.status==='waiting'||result.status==='running')throw new ClipError('Missing terminal decision.')
  const decisionMs=result.at
  const missing=samples.reduce((n,s)=>n+Number(!s.green||!s.red),0)
  const gaps=samples.slice(1).map((s,i)=>s.t-samples[i].t)
  return {
    id:clip.id,task:clip.task,expected:clip.expected??null,observed:result.status,reason:result.reason,
    source:input,calibration:clip.calibration??null,pixelTimelineSha256,registration,
    continuity:continuity(samples,clip.task,result),
    window:{startMs:clip.startMs,requestedMs:clip.durationMs,lastSampleMs:last.t,
      clipped:input.durationMs===null?null:input.durationMs>clip.startMs+clip.durationMs},
    timing:{onsetMs:result.onset,decisionMs,evidenceSpanMs:decisionMs-result.onset,eventMs:clip.eventMs??null,
      labelToDecisionMs:clip.expected===result.status&&clip.eventMs!==undefined?decisionMs-clip.eventMs:null},
    evidence:{frames:samples.length,maxGapMs:Math.max(0,...gaps),missingFrames:missing,
      samplesAfterDecision:samples.filter(s=>s.t>result.at).length,finalFramePass:finalFrame(last,clip.task)},
    ...(tracks?{tracks:samples,offsets}:{})
  }
}

type Success=Awaited<ReturnType<typeof inspect>>
type Failure={id:string,expected:Label|null,observed:'error',error:string}
function summary(rows:(Success|Failure)[]){
  const completed=rows.filter((r):r is Success=>r.observed!=='error')
  const scored=completed.filter(r=>r.expected!==null)
  const unsafe=scored.filter(r=>r.expected!=='ready')
  const exact=scored.filter(r=>r.observed===r.expected).length
  const labelled=rows.filter(r=>r.expected!==null)
  const delays=scored.flatMap(r=>r.timing.labelToDecisionMs===null?[]:[r.timing.labelToDecisionMs]).sort((a,b)=>a-b)
  const hist=(records:(Success|Failure)[])=>Object.fromEntries([...labels,'error'].map(label=>[label,records.filter(r=>r.observed===label).length]))
  return {
    total:rows.length,completed:completed.length,errors:rows.length-completed.length,byVerdict:hist(rows),
    alignmentHolds:completed.filter(r=>r.registration.state==='shift').length,
    continuityHolds:completed.filter(r=>r.continuity?.severity==='discrepancy').length,
    continuityChecks:completed.filter(r=>r.continuity?.severity==='inspect').length,
    alignmentChecks:completed.filter(r=>['transient','unknown'].includes(r.registration.state)).length,
    labels:labelled.length?{
      supplied:labelled.length,scored:scored.length,exact,unsafe:unsafe.length,
      falseReady:unsafe.filter(r=>r.observed==='ready').length,
      baselineFalseReady:unsafe.filter(r=>r.evidence.finalFramePass).length,
      confusion:Object.fromEntries(labels.map(label=>[label,hist(labelled.filter(r=>r.expected===label))])),
      timedMatches:delays.length,p95LabelToDecisionMs:delays.length?delays[Math.ceil(.95*delays.length)-1]:null,
    }:null
  }
}

export async function audit(manifest:string,tracks=false){
  if(extname(manifest).toLowerCase()!=='.json')throw Error('Supply a local JSON manifest.')
  const path=await realpath(manifest)
  const meta=await stat(path)
  if(!meta.isFile()||meta.size>256*1024||extname(path).toLowerCase()!=='.json')throw Error('Use a JSON file under 256 KiB.')
  let raw:unknown
  try{raw=JSON.parse(await readFile(path,'utf8'))}catch{throw Error('Unable to parse the manifest JSON.')}
  const parsed=manifestSchema.safeParse(raw)
  if(!parsed.success)throw Error(parsed.error.issues.slice(0,4).map(e=>e.path.join('.')+' — '+e.message).join('\n'))
  const tools=await decoderVersion()
  const rows:(Success|Failure)[]=[]
  for(const clip of parsed.data.clips){
    try{rows.push(await inspect(dirname(path),clip,tracks))}
    catch(error){
      if(!(error instanceof ClipError))throw error
      rows.push({id:clip.id,expected:clip.expected??null,observed:'error',error:error.message})
    }
  }
  return {version:1,tools,station:{width,height,policy,homes,bins,minimumFrameIntervalMs:75},summary:summary(rows),rows}
}

async function main(){
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    out:{type:'string'},tracks:{type:'boolean'},strict:{type:'boolean'},help:{type:'boolean'}
  }})
  const usage='Usage: node_modules/.bin/tsx scripts/video/audit.ts manifest.json [--tracks] [--strict] [--out new-report.json]'
  if(values.help){console.log(usage);return}
  if(positionals.length!==1)throw Error(usage)
  if(values.out!==undefined&&extname(values.out).toLowerCase()!=='.json')throw Error('The output path must end in .json.')
  const report=await audit(positionals[0],values.tracks)
  const output=JSON.stringify(report,null,2)+'\n'
  if(values.out){
    await writeFile(values.out,output,{encoding:'utf8',mode:0o600,flag:'wx'})
    console.error(JSON.stringify(report.summary))
  }else process.stdout.write(output)
  const {errors,labels:score}=report.summary
  process.exitCode=errors?2:values.strict&&score&&score.exact!==score.scored?1:0
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  main().catch(e=>{console.error('Kinetic video audit — '+e.message);process.exitCode=2})
}
