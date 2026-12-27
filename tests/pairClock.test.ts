import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {followPair,type PairReading} from '../src/pairClock.ts'

function meter(){
 let id=0,now=0
 const tasks=new Map<number,()=>void>()
 const timer={
  now:()=>now,
  schedule:(cb:()=>void)=>{tasks.set(++id,cb);return id},
  cancel:(n:number)=>{tasks.delete(n)}
 }
 async function step(ms=16){
  now+=ms
  const list=Array.from(tasks.values());tasks.clear()
  list.forEach(f=>f())
  await new Promise(r=>setImmediate(r))
 }
 function camera(){
  return {
   readyState:3,seeking:false,paused:true,currentTime:0,ended:false,duration:316/30,error:null as MediaError|null,
   pause(){this.paused=true},
   async play(){this.paused=false}
  }
 }
 const a=camera(),b=camera(),readings:PairReading[]=[],stops:number[]=[]
 function run(playing=true,from=125,through=275){
  return followPair([a,b],{fps:30,frames:316,from,through,playing,
   read:d=>readings.push(d),stop:f=>stops.push(f)},timer)
 }
 return {run,a,b,step,stops,tasks,last:()=>readings.at(-1)}
}

test('neither camera starts before metadata, seek and current image are ready on both',async()=>{
 const {a,b,run,step,last}=meter()
 b.readyState=0
 run()
 await step()
 assert(a.paused&&b.paused)
 b.readyState=1
 await step()
 assert.equal(a.currentTime,b.currentTime)
 assert.equal(Math.floor(a.currentTime*30),125)
 b.seeking=true;b.readyState=2
 await step()
 assert(a.paused&&b.paused)
 b.seeking=false
 await step();await step()
 assert(!a.paused&&!b.paused)
 assert.deepEqual(last(),{phase:'playing',frame:125,other:125})
})

test('one-frame lag is visible, larger drift pauses both views before returning to the earlier position',async()=>{
 const {a,b,run,step,last,stops,tasks}=meter()
 run()
 await step();await step()
 a.currentTime=151/30;b.currentTime=150/30
 await step()
 assert.deepEqual(last(),{phase:'playing',frame:151,other:150})
 a.currentTime=153/30
 await step()
 assert.deepEqual(last(),{phase:'seeking',target:150})
 assert(a.paused&&b.paused)
 await step();await step()
 assert.deepEqual(last(),{phase:'playing',frame:150,other:150})
 a.currentTime=277/30;b.currentTime=276/30
 await step()
 assert.deepEqual(stops,[275])
 assert(a.paused&&b.paused)
 assert.equal(tasks.size,0)
})

test('a rapid seek cancels pending work and only the last paused frame is acknowledged',async()=>{
 const {a,b,run,step,last,tasks}=meter()
 const close=run(false,260)
 close()
 run(false,155)
 await step()
 assert.deepEqual(last(),{phase:'still',frame:155,other:155})
 assert.equal(Math.floor(a.currentTime*30),155)
 assert.equal(Math.floor(b.currentTime*30),155)
 assert(a.paused&&b.paused)
 assert.equal(tasks.size,0)
})

test('unavailable, short and stalled cameras stop the pair without reporting alignment',async()=>{
 for(const mode of ['failed','short','slow','blocked','stuck']){
  const {a,b,run,step,last,stops,tasks}=meter()
  if(mode==='failed')b.error={code:3} as MediaError
  if(mode==='short')b.duration=8
  if(mode==='slow')b.readyState=1
  if(mode==='blocked')b.play=async()=>{throw Error('no playback')}
  run()
  await step();await step();await step(8300)
  assert.equal(last()?.phase,'error',mode)
  assert.deepEqual(stops,[125])
  assert(a.paused&&b.paused)
  assert.equal(tasks.size,0)
 }
})

test('sustained drift has a bounded retry budget and an old play rejection cannot interrupt a later seek',async()=>{
 const {a,b,run,step,last,stops}=meter()
 let cancel!:(reason:string)=>void
 b.play=()=>new Promise<void>((_,reject)=>{cancel=reject})
 const close=run()
 await step()
 close()
 b.play=async()=>{b.paused=false}
 run(false,175)
 cancel('stale')
 await step()
 assert.deepEqual(last(),{phase:'still',frame:175,other:175})
 assert.deepEqual(stops,[])
 run()
 for(let i=0;i<5;i++){
  await step();await step()
  a.currentTime+=.1
  await step()
 }
 assert.equal(last()?.phase,'error')
 assert.equal(stops.length,1)
 assert(a.paused&&b.paused)
})
