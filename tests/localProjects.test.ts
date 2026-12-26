import test,{beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {readFileSync} from 'node:fs'
import {decide,fromField,localLog,reviewFile} from '../src/desk.ts'
import {importFolder} from '../src/field.ts'
import {saveProject,listProjects,loadProject,deleteProject,projectBytes} from '../src/projects.ts'
import {reordered} from './robotics/relayout.ts'

beforeEach(()=>{globalThis.indexedDB=new IDBFactory()})
const content='episode_index,frame_index,timestamp,action.0\n10,0,0,1\n10,1,0.033,1\n27,0,0,0\n27,1,0.033,1\n'
const log=()=>localLog(new File([content],'joints.csv'))

test('a saved log retains sparse IDs, review input and a selectable pending queue',async()=>{
 const data=await log()
 data.checks[27]={decision:'keep',note:'Matches wrist playback.'}
 data.episode=1
 assert.deepEqual(await indexedDB.databases(),[])
 const handle=await saveProject(data,false,'  Calibration B  ')
 const [card]=await listProjects()
 assert.equal(card.name,'Calibration B')
 assert.equal(card.pending,1)
 assert.equal(card.bytes,content.length)
 const reopened=await loadProject(handle.id)
 assert.equal(reopened.episode,1)
 assert.equal(reopened.project?.saved,reopened.checks)
 assert.equal(reopened.checks[27].note,data.checks[27].note)
 assert.equal(await reopened.file?.text(),content)
 assert.equal((await loadProject(handle.id,'pending')).episode,0)
 assert.deepEqual(reviewFile(reopened),reviewFile(data))
})
test('the first concurrent writer wins, stale deletes and writes fail and forking preserves both copies',async()=>{
 const first=await saveProject(await log(),false,'Collection')
 const [card]=await listProjects()
 const [a,b]=await Promise.all([loadProject(first.id),loadProject(first.id)])
 const attempts=await Promise.allSettled([saveProject(decide(a,'keep'),false),saveProject(decide(b,'exclude'),false)])
 assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1)
 assert.equal(attempts.filter(x=>x.status==='rejected').length,1)
 await assert.rejects(deleteProject(card),/changed/)
 const [latest]=await listProjects()
 assert.equal(latest.version,2)
 const copy=await saveProject(decide(b,'exclude'),false,'Separate pass')
 assert.notEqual(copy.id,first.id)
 await deleteProject(latest)
 await assert.rejects(loadProject(first.id),/unavailable/)
 await assert.rejects(saveProject(a,false),/deleted/)
 assert.equal((await loadProject(copy.id)).checks[10].decision,'exclude')
 assert.equal((await listProjects()).length,1)
})
test('a project cannot be rebound to another recording or saved with swapped log bytes',async()=>{
 const data=await log()
 await assert.rejects(saveProject(data,false,'  '),/name/)
 const other=await localLog(new File([content.replace('10,0,0,1','10,0,0,4')],'joints.csv'))
 await assert.rejects(saveProject({...data,file:other.file},false,'Wrong bytes'),/changed/)
 assert.deepEqual(await listProjects(),[])
 const project=await saveProject(data,false,'First log')
 await assert.rejects(saveProject({...other,project},false),/changed/)
 assert.equal((await loadProject(project.id)).logSha256,data.logSha256)
})
test('prepared folders retain just the manifest and referenced clips and detect corrupt saved media',async()=>{
 const {p}=reordered('d1v1',[0])
 const doc=new File([JSON.stringify(p)],'field-robot.json')
 const cam=p.episodes[0].cameras[0].file
 const video=new File([readFileSync('public/assets/'+cam)],cam,{type:'video/mp4'})
 const data=fromField(await importFolder([doc,video,new File(['test'],'extra.mp4'),new File(['test'],'notes.txt')]))
 assert.equal(projectBytes(data),doc.size+video.size)
 const saved=await saveProject(data,false,'Local cameras')
 const restored=await loadProject(saved.id)
 assert.deepEqual([...restored.field!.files!.keys()],[cam])
 assert.equal(restored.field?.documents?.length,1)
 assert.equal(restored.field?.manifestHash,data.field?.manifestHash)
 const req=indexedDB.open('kinetic-projects')
 await new Promise<void>((resolve,reject)=>{
  req.onsuccess=()=>{
   const tx=req.result.transaction('inputs','readwrite')
   const store=tx.objectStore('inputs'),record=store.get(saved.id)
   record.onsuccess=()=>{
    const item=record.result
    item.files[1].bytes=new Blob(['broken'])
    store.put(item,saved.id)
   }
   tx.oncomplete=()=>{req.result.close();resolve()}
   tx.onabort=()=>reject(tx.error)
  }
 })
 await assert.rejects(loadProject(saved.id),/does not match/)
})
