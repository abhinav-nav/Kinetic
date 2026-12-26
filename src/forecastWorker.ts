import {evaluate,type ForecastInput} from './commandForecast.ts'

// Same-origin module worker, one request per fit. The host terminates it
// when the reviewer cancels, changes the split or leaves the dialog.
self.onmessage=(event:MessageEvent<ForecastInput>)=>{
 try{self.postMessage({result:evaluate(event.data)})}
 catch(error){self.postMessage({error:error instanceof Error?error.message:'The motion forecast failed.'})}
}
