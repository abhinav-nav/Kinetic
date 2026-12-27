import {compareSplits,type Scope} from './overlap.ts'
import type {Dataset} from './desk.ts'

self.onmessage=async(event:MessageEvent<{left:Dataset,right:Dataset,scope:Scope}>)=>{
 try{
  const {left,right,scope}=event.data
  self.postMessage({result:await compareSplits(left,right,scope)})
 }catch(e){self.postMessage({error:e instanceof Error?e.message:'Could not compare these recordings.'})}
}
