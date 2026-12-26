import {checkSplit,type CheckSource} from './checkSplit.ts'
import reader from '../scripts/semantic/read_training.py?raw'
import forecast from '../scripts/semantic/forecast.py?raw'

self.onmessage=async(event:MessageEvent<{source:CheckSource,file:File}>)=>{
 try{
  const proof=await checkSplit(event.data.source,event.data.file,reader,forecast,progress=>self.postMessage({progress}))
  self.postMessage({proof})
 }catch(e){self.postMessage({error:e instanceof Error?e.message:'The split could not be verified.'})}
}
