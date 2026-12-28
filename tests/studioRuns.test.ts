import test,{beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {library,ProjectConflict,ProjectStorageError,type Saved} from '../src/studioRuns.ts'
import {fresh} from '../src/studioProject.ts'

beforeEach(()=>{globalThis.indexedDB=new IDBFactory()})
const original=():Saved=>({id:'shared',project:fresh(),time:100,runs:[],versions:[]})

test('a blocked storage API reports a recoverable error and leaves the previous run intact',async()=>{
 const [saved]=await library(original())
 const open=indexedDB.open.bind(indexedDB)
 indexedDB.open=()=>{throw new DOMException('Raw browser diagnostic','SecurityError')}
 try{
  await assert.rejects(library({...saved,project:{...saved.project,name:'new'}},saved.time),ProjectStorageError)
  await assert.rejects(library(saved.id,saved.time),ProjectStorageError)
 }finally{indexedDB.open=open}
 assert.deepEqual(await library(),[saved])
})

test('an unavailable project store rejects instead of leaving save pending',async()=>{
 const r=indexedDB.open('kinetic-projects-v1',1)
 await new Promise<void>((resolve,reject)=>{
  r.onsuccess=()=>{r.result.close();resolve()}
  r.onerror=()=>reject(r.error)
 })
 await assert.rejects(library(original()),ProjectStorageError)
})

test('only one simultaneous save succeeds and a stale tab can keep a separate copy',async()=>{
 const [opened]=await library(original())
 const a={...opened,versions:[opened.project]}
 const b={...opened,project:{...opened.project,name:'Second tab'}}
 const results=await Promise.allSettled([library(a,opened.time),library(b,opened.time)])
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
 const rejected=results.find(r=>r.status==='rejected')
 assert(rejected?.reason instanceof ProjectConflict)
 const [latest]=await library()
 assert.deepEqual(rejected.reason.entries,[latest])
 assert(latest.time>opened.time,'Revisions must advance even within one millisecond')
 const other=results[0].status==='fulfilled'?b:a
 assert.deepEqual(latest.versions.length,other===b?1:0)
 const entries=await library({...other,id:'copy'})
 assert.equal(entries.length,2)
 assert.deepEqual(entries.find(e=>e.id==='shared'),latest)
 assert.deepEqual(entries.find(e=>e.id==='copy')?.project,other.project)
})

test('a stale delete cannot discard edits, and a stale save cannot silently revive a deletion',async()=>{
 const [opened]=await library(original())
 const [updated]=await library({...opened,time:99,project:{...opened.project,name:'New name'}},opened.time)
 await assert.rejects(library(opened.id,opened.time),ProjectConflict)
 await assert.rejects(library(original()),ProjectConflict)
 assert.deepEqual(await library(),[updated])
 assert.deepEqual(await library(updated.id,updated.time),[])
 await assert.rejects(library(updated,updated.time),ProjectConflict)
 assert.deepEqual(await library(),[])
})
