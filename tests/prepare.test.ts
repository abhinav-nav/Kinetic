import {test} from 'node:test'
import assert from 'node:assert/strict'
import {unzipSync} from 'fflate'
import {cameraPlan,inventory} from '../src/snapshot.ts'
import {selection,preparedZip} from '../src/prepareClient.ts'
import {checkInput,checkOutput,frame,maxHeader,maxInput,MiB,Packets,type Transfer} from '../src/prepareWire.ts'

function file(name:string,body='x'){
 const f=new File([body],name.split('/').at(-1)!)
 Object.defineProperty(f,'webkitRelativePath',{value:'private-lab/'+name})
 return f
}
function fixture(){
 const features={action:{shape:[1]},'observation.state':{shape:[1]},'images.wrist':{dtype:'video'},'images.front':{dtype:'video'}}
 const info={features,robot_type:'arm',codebase_version:'v2.1',total_frames:12,total_episodes:1,fps:30}
 return [file('meta/info.json',JSON.stringify(info)),file('meta/episodes.jsonl','{"episode_index":5,"length":12}'),
  file('meta/segment_tags.json','[]'),file('data/chunk-000/episode_000005.parquet'),
  file('videos/chunk-000/images.wrist/episode_000005.mp4','chosen'),file('videos/chunk-000/images.front/episode_000005.mp4'),
  file('videos/chunk-000/images.wrist/episode_000111.mp4'),file('.env'),file('README.md'),file('meta/tasks.jsonl'),file('script.py'),
  file('videos/chunk-000/other.wrist/episode_000005.mp4')]
}
const v3:Transfer={version:1,cameras:['wrist'],format:'v3.0',files:[
 'meta/info.json','meta/episodes/chunk-000/file-001.parquet','data/chunk-000/file-001.parquet','videos/observation.images.wrist/chunk-000/file-010.mp4'
].map(name=>({name,size:6}))}

test('preparation sends only the declared samples and selected episode cameras, with no root or unrelated files',async()=>{
 const files=fixture(),source=await inventory(files)
 const {header,bytes,chosen}=selection(files,source,cameraPlan(source,['wrist']).views)
 assert.deepEqual(chosen,files.slice(0,5))
 assert.deepEqual(header.cameras,['wrist'])
 assert.equal(bytes,chosen.reduce((s,f)=>s+f.size,0))
 assert.doesNotMatch(JSON.stringify(header),/private-lab|script|env|front|other|000111/)
 assert.equal(checkInput(v3).bytes,24)
})

test('station validates paths, camera scope, sizes and file count independently',()=>{
 const add=(name:string,size=1)=>({...v3,files:[...v3.files,{name,size}]})
 for(const name of ['/meta/info.json','meta/.env','../out','meta/../tasks','meta/info.json','meta/episodes.jsonl',
  'videos/observation.images.wrist/chunk-000/file-010.mp4','videos/stolen.wrist/chunk-000/file-011.mp4',
  'videos/images.front/chunk-000/file-011.mp4','videos/chunk-001/images.wrist/episode_000001.mp4',
  'videos/aux.wrist/chunk-000/file-011.mp4','data/evil/file-001.parquet','data/chunk-001/file-003.parquet\n',
  'data/chunk-000/file-100.parquet/../other','data\\chunk-000\\file-001.parquet'])
   assert.throws(()=>checkInput(add(name)))
 for(const extra of [{cameras:['--foo=bar']},{cameras:['wrist','wrist']},{cameras:['Wrist']},{format:'v2.1'},
  {output:'prepared'},{version:2},{files:v3.files.slice(1)},{files:Array(4097).fill(v3.files[0])}])
   assert.throws(()=>checkInput({...v3,...extra}))
 for(const size of [0,-1,1.1,Infinity,maxInput])assert.throws(()=>checkInput(add('data/chunk-001/file-003.parquet',size)))
 assert.throws(()=>checkInput(add('meta/segment_tags.json',2*MiB+1)))
})

test('streaming transfer works across byte boundaries and rejects truncated and trailing data',async()=>{
 const index=frame(v3)
 const bytes=new Uint8Array([...index,...Array.from({length:24},(_,i)=>i)])
 function start(data:Uint8Array,size=1){
  let pos=0
  return new Packets(async()=>{
   if(pos>=data.length)return {done:true}
   const part=data.subarray(pos,pos+=size)
   return {value:part}
  })
 }
 for(const width of [1,4,13,65_536]){
  const packets=start(bytes,width)
  const {raw,length}=await packets.message()
  assert.equal(length,index.length)
  assert.deepEqual(raw,v3)
  const collected:number[]=[]
  for(const f of v3.files)for await(const block of packets.take(f.size))collected.push(...block)
  assert.deepEqual(collected,Array.from(bytes.slice(index.length)))
  await packets.end()
 }
 const partial=start(bytes.subarray(0,index.length-1),8)
 await assert.rejects(partial.message(),/ended early/)
 const extra=start(bytes)
 await extra.message()
 await assert.rejects(extra.end(),/Extra bytes/)
 const header=new Uint8Array(4)
 new DataView(header.buffer).setUint32(0,maxHeader+1)
 await assert.rejects(start(header).message(),/length/)
})

test('prepared archive keeps only expected names, exact bytes and bounded clip sizes',async()=>{
 const manifest=new File(['{}'],'field-arm.json')
 const clip=new File([new Uint8Array([8,0,17,255])],'field-arm-42-0.mp4')
 const result=unzipSync(new Uint8Array(await (await preparedZip([manifest,clip])).arrayBuffer()))
 assert.deepEqual(Object.keys(result),[manifest.name,clip.name])
 assert.deepEqual(result[clip.name],new Uint8Array(await clip.arrayBuffer()))
 await assert.rejects(preparedZip([manifest,clip,new File(['a'],'../escape.mp4')]),/Unexpected/)
 await assert.rejects(preparedZip([manifest,clip,clip]),/Unexpected/)
 assert.throws(()=>checkOutput([manifest,{name:clip.name,size:64*MiB+1}]))
 assert.throws(()=>checkOutput([manifest,...Array.from({length:4},(_,i)=>({name:'field-arm-'+i+'-0.mp4',size:64*MiB}))]),/256 MiB/)
})
