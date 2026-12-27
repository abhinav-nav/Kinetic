import {fitForecast,type ForecastInput} from './commandForecast.ts'

// Same-origin module worker, one request per fit. The host terminates it
// when the reviewer cancels, changes the split or leaves the dialog.
self.onmessage=(event:MessageEvent<{input:ForecastInput,exclude?:number[]}>)=>{
 try{self.postMessage({result:fitForecast(event.data.input,event.data.exclude)})}
 catch(error){self.postMessage({error:error instanceof Error?error.message:'The motion forecast failed.'})}
}
