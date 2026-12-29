import {test} from 'node:test'
import assert from 'node:assert/strict'
import {droppedFiles,projectSelection} from '../src/projectFiles.ts'
import {splitFiles} from '../src/projectImport.ts'

const file=(name:string)=>new File([],name)
const leaf=(name:string)=>({isFile:true,name,file:(ok:(f:File)=>void)=>ok(file(name))})
function directory(name:string,...batches:unknown[][]){
 return {name,isDirectory:true,createReader(){
  let i=0
  return {readEntries:(ok:(entries:unknown[])=>void)=>ok(batches[i++]??[])}
 }}
}
const drop=(...entries:unknown[])=>droppedFiles({files:[],items:entries.map(entry=>({kind:'file',webkitGetAsEntry:()=>entry}))} as unknown as DataTransfer)

test('directory drops read every batch and keep relative paths for LeRobot filtering',async()=>{
 const folder=directory('demo',
  [directory('meta',[leaf('info.json')])],
  [directory('data',[directory('chunk-000',[leaf('episode_000001.parquet')])])],
  [directory('videos',[leaf('episode_000001.mp4')])])
 const files=await drop(folder)
 assert.deepEqual(files.map(f=>f.webkitRelativePath),['demo/meta/info.json','demo/data/chunk-000/episode_000001.parquet','demo/videos/episode_000001.mp4'])
 assert.equal(projectSelection(files).projects.length,0)
 const {tables,media,robot}=splitFiles(files)
 assert(robot)
 assert.equal(tables.length,2)
 assert.equal(media.length,1)
})
test('failed, overlapping and empty folder drops never return a partial selection',async()=>{
 const broken={isFile:true,name:'missing.csv',file:(_:unknown,reject:(e:unknown)=>void)=>reject(new DOMException('unreadable'))}
 await assert.rejects(drop(directory('bad',[leaf('first.csv')],[broken])),/entire drop/)
 await assert.rejects(drop(directory('empty')),/empty/)
 await assert.rejects(drop(directory('data',[leaf('first.csv')]),null),/entire drop/)
 await assert.rejects(drop(directory('same',[leaf('first.csv')]),directory('same',[leaf('second.csv')])),/same path/)
 const csv=file('one.csv')
 assert.deepEqual(await droppedFiles({files:[csv],items:[]} as unknown as DataTransfer),[csv])
})
test('mixed projects and loose data require a choice regardless of order, but Kinetic splits stay together',()=>{
 const raw=file('log.csv'),view=file('wrist.mp4')
 for(const name of ['project.json','my-export.json','bundle.KPROJECT']){
  const project=file(name)
  for(const batch of [[raw,view,project],[project,raw,view]]){
   const choice=projectSelection(batch)
   assert(choice.mixed)
   assert.deepEqual(choice.projects,[project])
   assert.deepEqual(choice.data,[raw,view])
  }
  assert(!projectSelection([project]).mixed)
 }
 assert(projectSelection([file('a.kproject'),file('b.kproject')]).mixed)
 const split=['train.csv','validation.csv','manifest.json','review.json'].map(file)
 assert.deepEqual(projectSelection(split),{projects:[],data:split,mixed:false})
})
