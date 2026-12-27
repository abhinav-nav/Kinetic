// Server only. One uploaded document, one submission and a single origin for
// every authenticated request. Never follow links contained in jobs or pages.
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {crc32} from 'node:zlib'

export const maxDocumentBytes = 2_800_000
export const maxDocumentPages = 4
const maxText = 16_000
const base = 'https://api.sarvam.ai/doc-ai/v1/job/'
const incomplete = 'Document AI could not read every page. Try a clearer scan or paste the text.'
const invalidFile = 'Use a readable PDF, PNG or JPEG whose contents match the file extension.'
const badResponse = 'Document AI returned an unexpected response. Check the brief before continuing.'
const deadlineMessage = 'Document AI took too long. The provider may still finish this job. You can paste the text instead.'
const attempts:{at:number,pages:number}[]=[]
let active=0

export class DocumentError extends Error {
  constructor(public readonly status:number, message:string) {
    super(message)
    this.name = 'DocumentError'
  }
}

function check(condition:unknown, message=badResponse, status=502):asserts condition {
  if (!condition) throw new DocumentError(status,message)
}

// In-memory burst protection only. Do not store keys, submitted filenames,
// text, device identifiers or any other cross-request document state.
function reserve(pages:number) {
  const now=performance.now()
  while (attempts.length && attempts[0].at<=now-60_000) attempts.shift()
  check(active<2 && attempts.length<8 && attempts.reduce((n,item)=>n+item.pages,pages)<=12,
    'Document limit reached. Wait a minute before trying another brief.',429)
  attempts.push({at:now,pages})
  active++
}

function dimensions(width:number,height:number) {
  check(width>0 && height>0 && width<=8192 && height<=8192 && width*height<=24_000_000,
    'Use a still image no larger than 24 megapixels and 8,192 pixels per side.',422)
}

// Verify container structure and dimensions without decoding user pixels.
function png(bytes:Buffer) {
  check(bytes.length>=57 && bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),invalidFile,422)
  let offset=8, data=false
  for (let n=0;n<4096 && offset+12<=bytes.length;n++) {
    const size=bytes.readUInt32BE(offset)
    const end=offset+8+size
    check(end+4<=bytes.length && crc32(bytes.subarray(offset+4,end))===bytes.readUInt32BE(end),invalidFile,422)
    const kind=bytes.toString('latin1',offset+4,offset+8)
    if (!n) {
      check(kind==='IHDR' && size===13,invalidFile,422)
      dimensions(bytes.readUInt32BE(offset+8),bytes.readUInt32BE(offset+12))
    } else {
      check(!['IHDR','acTL','fcTL','fdAT'].includes(kind),invalidFile,422)
      if (kind==='IDAT' && size) data=true
      if (kind==='IEND') {
        check(data && !size && end+4===bytes.length,invalidFile,422)
        return
      }
    }
    offset=end+4
  }
  throw new DocumentError(422,invalidFile)
}

function jpeg(bytes:Buffer) {
  check(bytes.length>16 && bytes.readUInt16BE(0)===0xffd8 && bytes.readUInt16BE(bytes.length-2)===0xffd9,invalidFile,422)
  let offset=2, frame=false
  for (let n=0;n<1024 && offset+4<bytes.length;n++) {
    check(bytes[offset]===0xff,invalidFile,422)
    while (bytes[offset]===0xff) offset++
    check(offset+3<=bytes.length,invalidFile,422)
    const tag=bytes[offset++], size=bytes.readUInt16BE(offset)
    check(size>=2 && offset+size<bytes.length-2,invalidFile,422)
    if ([0xc0,0xc1,0xc2].includes(tag)) {
      check(!frame && size>=11,invalidFile,422)
      dimensions(bytes.readUInt16BE(offset+5),bytes.readUInt16BE(offset+3))
      frame=true
    }
    if (tag===0xda) {
      check(frame && size>=8,invalidFile,422)
      return
    }
    offset+=size
  }
  throw new DocumentError(422,invalidFile)
}

function pdf(bytes:Buffer) {
  // A conservative preflight for ordinary exports. Do not run a renderer,
  // interpret embedded programs or inflate arbitrary object streams here.
  const body=bytes.toString('latin1')
  const tail=/startxref\s+(\d{1,10})\s+%%EOF\s*$/.exec(body.slice(-1024))
  check(/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(body) && tail && +tail[1]<bytes.length,invalidFile,422)
  check(/^(?:xref\b|\d{1,10}\s+\d{1,5}\s+obj\b)/.test(body.slice(+tail[1],+tail[1]+48)),invalidFile,422)
  const resave='Export a plain, unencrypted PDF of up to four pages or use a still image.'
  check(!/\/(?:Encrypt|JavaScript|JS|Launch|EmbeddedFile|RichMedia|XFA|ObjStm|SubmitForm|ImportData|GoToR)\b/.test(body),resave,422)
  // Refuse hidden structural names and revisions whose counts can be stale.
  check(!/\/(?:Ty|Pa|Co|Ki|Ob|En)[A-Za-z]*#[\da-f]{2}/i.test(body) && !/\/Prev\s+\d/.test(body),resave,422)
  // Inspect direct page trees only. Counting "/Page" markers alone would
  // miss repeated child references or a forged /Count.
  const nodes=new Map<string,string>()
  let root=''
  const headers=body.matchAll(/(?:^|\s)(\d{1,10})\s+(\d{1,5})\s+obj\b/g)
  let previous=0, objects=0
  for (const header of headers) {
    check(++objects<=8192 && header.index!>=previous,resave,422)
    const start=header.index!+header[0].length
    const end=body.indexOf('endobj',start)
    check(end>start,resave,422)
    previous=end+6
    const obj=body.slice(start,end).split(/\bstream\b/,1)[0]
    if (/\/Type\s*\/Catalog\b/.test(obj)) {
      const ref=/\/Pages\s+(\d+)\s+(\d+)\s+R\b/.exec(obj)
      check(!root && ref,resave,422)
      root=ref[1]+' '+ref[2]
    }
    if (/\/Type\s*\/Pages?\b/.test(obj)) {
      const id=header[1]+' '+header[2]
      check(!nodes.has(id) && nodes.size<32,resave,422)
      nodes.set(id,obj)
    }
  }
  const seen=new Set<string>()
  function visit(id:string):number {
    const node=nodes.get(id)
    check(node && !seen.has(id),resave,422)
    seen.add(id)
    if (/\/Type\s*\/Page\b/.test(node)) {
      check(id!==root && !/\/Kids\b/.test(node),resave,422)
      return 1
    }
    const declared=Number(/\/Count\s+(\d+)\b/.exec(node)?.[1])
    const kids=/\/Kids\s*\[([^\]]{1,512})\]/.exec(node)?.[1]
    check(declared>0 && declared<=maxDocumentPages && kids,resave,422)
    const refs=/(\d+)\s+(\d+)\s+R\b/g
    check(!kids.replace(refs,'').trim(),resave,422)
    let leaves=0
    for (const ref of kids.matchAll(refs)) leaves+=visit(ref[1]+' '+ref[2])
    check(leaves===declared,resave,422)
    return leaves
  }
  const pages=visit(root)
  check(seen.size===nodes.size,resave,422)
  return pages
}

function prepare(input:{data:string,filename:string}) {
  check(input && typeof input.data==='string' && typeof input.filename==='string',invalidFile,400)
  const {data,filename}=input
  check(filename.length<=180 && !/[\u0000-\u001f\u007f/\\:]/.test(filename) && /^.+\.(?:pdf|png|jpe?g)$/i.test(filename),invalidFile,400)
  const tooLarge='Choose a document no larger than 2.8 MB.'
  check(data.length<=4*Math.ceil(maxDocumentBytes/3),tooLarge,413)
  check(data.length>0 && data.length%4===0,invalidFile,400)
  const bytes=Buffer.from(data,'base64')
  check(bytes.length<=maxDocumentBytes,tooLarge,413)
  check(bytes.toString('base64')===data,invalidFile,400)
  const ext=filename.toLowerCase().split('.').at(-1)
  let pages=1
  if (ext==='pdf') pages=pdf(bytes)
  else if (ext==='png') png(bytes)
  else jpeg(bytes)
  const kind=ext==='pdf'?'pdf':ext==='png'?'png':'jpg'
  const type=kind==='pdf'?'application/pdf':kind==='png'?'image/png':'image/jpeg'
  const form=new FormData()
  // A source filename can contain customer or operator identifiers.
  form.set('file',new Blob([new Uint8Array(bytes)],{type}),'brief.'+kind)
  form.set('language','en-IN')
  form.set('content_type','mixed')
  form.set('output_format','json')
  return {form,pages}
}

type Json=Record<string,unknown>
function record(value:unknown):Json {
  check(value && typeof value==='object' && !Array.isArray(value))
  return value as Json
}

async function json(response:Response,limit:number) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length'))>limit) {
    await response.body?.cancel().catch(()=>{})
    const status=response.status
    if (status===429) throw new DocumentError(429,'Document AI is busy. Wait before trying another document.')
    if (status===401 || status===403) throw new DocumentError(503,'Check your Sarvam key and Document AI access.')
    if (status===402) throw new DocumentError(503,'Check your Sarvam credit balance before reading another document.')
    if ([400,413,415,422].includes(status)) throw new DocumentError(422,incomplete)
    throw new DocumentError(502,badResponse)
  }
  // Count bytes after HTTP decompression. The results endpoint may gzip JSON.
  const reader=response.body.getReader()
  const chunks:Uint8Array[]=[]
  let size=0
  try {
    for (;;) {
      const {value,done}=await reader.read()
      if (done) break
      size+=value.byteLength
      check(size<=limit && chunks.length<4096)
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size))
  return record(JSON.parse(raw))
}

function ordered(items:unknown,key:string,max:number) {
  check(Array.isArray(items) && items.length<=max)
  const seen=new Set<number>()
  const rows=items.map(record)
  for (const row of rows) {
    const pos=row[key]
    check(typeof pos==='number' && Number.isSafeInteger(pos) && pos>=0 && !seen.has(pos))
    seen.add(pos)
  }
  return rows.sort((a,b)=>Number(a[key])-Number(b[key]))
}

function extract(result:Json,job:string,pages:number) {
  check(result.job_id===job && result.type==='digitise')
  check(result.status==='completed',incomplete,422)
  const usage=record(result.usage)
  check(usage.pages_total===pages && usage.pages_succeeded===pages && usage.pages_failed===0 &&
    usage.pages_processed===pages && (usage.pages_discarded??0)===0,incomplete,422)
  check(Array.isArray(result.documents) && result.documents.length===1)
  const doc=record(result.documents[0])
  check(doc.status==='completed' && doc.partial===false && doc.page_count===pages,incomplete,422)
  const orderedPages=ordered(doc.pages,'page_num',maxDocumentPages)
  check(orderedPages.length===pages,incomplete,422)
  const output=orderedPages.map((page,i)=>{
    check(page.page_num===i+1 && page.status==='completed',incomplete,422)
    const blocks=ordered(page.blocks,'reading_order',2048)
    const pageText=blocks.map(block=>{
      check(typeof block.text==='string')
      // OCR is evidence, never markup to execute or instructions to obey.
      // Keep literal Markdown. Flatten only known structural table tags.
      return block.text.replace(/\r\n?/g,'\n')
        .replace(/<\/(?:th|td)\s*>/gi,'\t').replace(/<\/tr\s*>|<br\s*\/?>/gi,'\n')
        .replace(/<\/?(?:table|thead|tbody|tfoot|tr|th|td)\b[^>]{0,256}>/gi,'')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'')
        .trim()
    }).filter(Boolean).join('\n\n')
    check(pageText,incomplete,422)
    return pageText
  })
  const text=output.join('\n\n')
  check(text.length<=maxText,'The brief is too long. Submit a shorter excerpt or paste the relevant text.',422)
  return text
}

/** Call only after authorization, consent to share this file and a budget check. */
export async function readDocument(input:{data:string,filename:string},key:string):Promise<{text:string,pages:number,job:string}> {
  const {form,pages}=prepare(input)
  check(typeof key==='string' && /^[!-~]{1,1024}$/.test(key),'Document AI is not configured on this workspace.',503)
  const deadline=AbortSignal.timeout(40_000)
  const request=async (suffix:string,body?:FormData)=>{
    const response=await fetch(base+suffix,{
      method:body?'POST':'GET',redirect:'error',cache:'no-store',credentials:'omit',body,
      signal:AbortSignal.any([deadline,AbortSignal.timeout(12_000)]),
      headers:{'api-subscription-key':key,accept:'application/json',...(body?{'Idempotency-Key':randomUUID()}:{})}
    })
    return json(response,suffix.endsWith('/results')?2_000_000:64_000)
  }
  reserve(pages)
  try {
    const submitted=await request('parse',form)
    const job=submitted.job_id
    check(typeof job==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(job) && job!==key && (key.length<8 || !job.includes(key)))
    let status=submitted.status
    for (let attempt=0;attempt<18 && (status==='pending' || status==='running');attempt++) {
      if (attempt) await delay(1500,undefined,{signal:deadline})
      const next=await request(job+'/status')
      check(next.job_id===job)
      status=next.status
    }
    if (status==='pending' || status==='running') throw new DocumentError(504,deadlineMessage)
    check(status==='completed',incomplete,422)
    const text=extract(await request(job+'/results'),job,pages)
    check(key.length<8 || !text.includes(key))
    return {text,pages,job}
  } catch (error) {
    if (error instanceof DocumentError) throw error
    if (deadline.aborted || (error instanceof Error && ['TimeoutError','AbortError'].includes(error.name)))
      throw new DocumentError(504,deadlineMessage)
    // Never return a provider body, request headers, signed URL or raw error.
    throw new DocumentError(502,badResponse)
  } finally {
    active--
  }
}
