import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {zipSync,unzipSync} from 'fflate'
import {preparePair,referenceHash} from '../src/runComparison.ts'
import {archiveMembers} from '../src/robotArchive.ts'
import {fileAssets,mediaProject} from '../src/projectEvidence.ts'
import {attach,local} from '../src/projectImport.ts'
import {assetKey,fresh,serialize} from '../src/studioProject.ts'
import {backupZip,readBackup,restoreBackup,extractedOriginals} from '../src/studioBackup.ts'

function nested(bytes:BlobPart,path:string){
 const file=new File([bytes],path.split('/').at(-1)!)
 Object.defineProperty(file,'webkitRelativePath',{value:path})
 return file
}
const read=async(blob:Blob)=>readBackup(await archiveMembers(new File([blob],'kinetic-originals.zip')))
const pack=(entries:Record<string,Uint8Array>)=>new Blob([zipSync(entries).slice().buffer])
async function fixture(){
 const path='run/part..01/assembly.csv'
 const table=nested(readFileSync('studio/templates/assembly.csv'),path)
 const t=await local([table])
 const {data,project}=await attach(fresh(),t,t.mapping,t.fps)
 const camera=nested(readFileSync('public/assets/field-so101-0-0.mp4'),'run/video/episode_0.mp4')
 const {assets}=await fileAssets(data,[camera])
 const p={...project,assets}
 const zip=await backupZip(serialize(p),[table,camera])
 return {zip,table,camera,p,data}
}

test('Studio originals ZIP and its extracted folder restore the same source, episode split and evidence',async()=>{
 const {zip,table,camera,p,data}=await fixture()
 const bundle=await read(zip)
 assert(bundle)
 const extracted=await extractedOriginals([camera,table].map((f,i)=>nested(f,'original/'+(1-i)+'/'+f.webkitRelativePath)),[nested(table,'original/0/'+table.webkitRelativePath)],p)
 assert(extracted)
 for(const input of [bundle,extracted]){
  const restored=await restoreBackup(input)
  assert.deepEqual(restored.d,data)
  assert.deepEqual(restored.p,p)
  assert.equal(restored.originals[0].webkitRelativePath,table.webkitRelativePath)
  const linked=restored.files.get(assetKey(p.assets[0]))!
  assert.equal(linked.type,'video/mp4')
  assert.deepEqual(await linked.arrayBuffer(),await camera.arrayBuffer())
 }
 const existing={...p,name:'Local draft'}
 const restored=await restoreBackup(bundle,{p:existing,files:new Map(),originals:[]})
 assert.equal(restored.p,existing)
})
test('a legitimate original/0 source folder is not rewritten',async()=>{
 const {table}=await fixture()
 const original=nested(table,'original/0/assembly.csv')
 const t=await local([original])
 const {project}=await attach(fresh(),t,t.mapping,t.fps)
 assert.equal(await extractedOriginals([original],[original],project),undefined)
})
test('a modified signal, substituted evidence or inconsistent ZIP structure cannot restore a review',async()=>{
 const {zip,table}=await fixture()
 const entries=unzipSync(new Uint8Array(await zip.arrayBuffer()))
 const signal='original/0/'+table.webkitRelativePath
 const camera='original/1/run/video/episode_0.mp4'
 const changed={...entries,[signal]:new TextEncoder().encode((await table.text()).replace('0.02,','0.03,'))}
 await assert.rejects(restoreBackup((await read(pack(changed)))!),/Different data or split/)
 await assert.rejects(restoreBackup((await read(pack({...entries,[camera]:entries[signal]})))!),/Evidence differs/)
 await assert.rejects(read(pack({...entries,'original/0/another.csv':entries[signal]})),/Incomplete/)
 await assert.rejects(read(pack({...entries,'original/2/../unexpected.csv':entries[signal]})),/relative paths|Unable to open this ZIP/)
 const members=await archiveMembers(new File([zip],'oversize.zip'))
 members[1].size=65*1024**2
 await assert.rejects(readBackup(members),/Incomplete/)
 assert.equal(await read(pack({'data.csv':entries[signal]})),undefined)
})
test('media review backups stay review only and evidence alone cannot fabricate a training dataset',async()=>{
 const {camera,p}=await fixture()
 const {p:media,d}=await mediaProject(fresh(),[camera])
 const restored=await restoreBackup((await read(await backupZip(serialize(media),[camera])))!)
 assert.deepEqual(restored.d,d)
 assert.equal(restored.d?.states.length,0)
 const partial=await restoreBackup((await read(await backupZip(serialize(p),[camera])))!)
 assert.equal(partial.files.size,1)
 assert.equal(partial.d,undefined)
})

test('comparison ZIP restores the selected project locally, ignores checkpoints and rejects mismatched inputs',async t=>{
 t.mock.method(globalThis,'fetch',async(path:string)=>new Response(readFileSync('public'+path)))
 const {held,restored}=await preparePair(20)
 t.mock.method(globalThis,'fetch',async()=>assert.fail('Opening a comparison should work offline'))
 const encode=(s:string)=>new TextEncoder().encode(s)
 const summary=(id:number)=>encode(JSON.stringify({version:1,snapshot:referenceHash,audit:{id},scores:{after:999}}))
 const entries={'comparison.json':summary(20),'restored.kproject':encode(restored)}
 const members=await archiveMembers(new File([pack(entries)],'comparison.zip'))
 const bundle=await readBackup([...members,{path:'restored.zip',size:10,read:async()=>assert.fail('Do not open nested checkpoints')}])
 assert(bundle)
 assert.equal(bundle.comparison?.id,20)
 const active=await restoreBackup(bundle)
 assert.equal(active.d?.episodes.length,53)
 assert.equal(active.p.decisions.find(d=>d.id===20)?.action,'relabel')
 assert.equal(active.p.decisions.filter(d=>d.action==='hold').length,7)
 assert.deepEqual(active.originals,[])
 await assert.rejects(restoreBackup(bundle,active),/separate project/)
 await assert.rejects(readBackup([...members,members[0]]),/Invalid training comparison/)
 await assert.rejects(readBackup(members.map(m=>({...m,size:67_108_865}))),/Invalid training comparison/)
 await assert.rejects(read(pack({...entries,'comparison.json':summary(50)})),/Invalid training comparison/)
 await assert.rejects(read(pack({...entries,'restored.kproject':encode(held)})),/Invalid training comparison/)
 const altered=JSON.parse(restored)
 altered.project.fit.seed=10
 await assert.rejects(read(pack({...entries,'restored.kproject':encode(JSON.stringify(altered))})),/Invalid training comparison/)
 altered.telemetry+=' '
 await assert.rejects(read(pack({...entries,'restored.kproject':encode(JSON.stringify(altered))})),/fingerprint/)
})
