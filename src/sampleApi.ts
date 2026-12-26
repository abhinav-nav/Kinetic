import {TeamError,type User,type Event,type Project,type Item,type Responses} from './workspaceApi.ts'

export type SampleSnapshot={user:User,project:Project,items:Item[],events:Event[],expires:string,packaged?:boolean}
type Actions={
 status:SampleSnapshot,open:Responses['open'],claim:SampleSnapshot,release:SampleSnapshot,
 decide:SampleSnapshot,reset:SampleSnapshot,logout:{ok:true}
}
type Started=SampleSnapshot&{token:string}
const key='kinetic-sample-session-v1'
const guest=/^kd1_[A-Za-z0-9_-]{43}$/
let current:string|undefined
function token(){
 if(current===undefined){
  try{current=sessionStorage.getItem(key)??''}catch{current=''}
 }
 return guest.test(current)?current:''
}
function keep(value:string){
 current=value
 try{if(value)sessionStorage.setItem(key,value);else sessionStorage.removeItem(key)}catch{/* Memory only. */}
}
export function forgetSample(){keep('')}

async function request(action:keyof Actions|'start',body:unknown,auth:string){
 const response=await fetch('/api/team/sample/'+action,{
  method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{})},
  body:JSON.stringify(body),redirect:'error',cache:'no-store',credentials:'omit',
  signal:AbortSignal.timeout(action==='start'?90000:20000)
 }).catch(()=>{throw new TeamError('The sample station did not respond. Check the running station and retry.',0)})
 const data=await response.json().catch(()=>null)
 if(!response.ok){
  if(response.status===401&&token()===auth)forgetSample()
  throw new TeamError(typeof data?.error==='string'?data.error:'The sample is unavailable.',response.status)
 }
 if(!data||typeof data!=='object')throw new TeamError('Unexpected sample response.',502)
 if(data.items)data.packaged=response.headers.get('X-Kinetic-Sample-Evidence')==='packaged'
 return data
}

export async function sample<A extends keyof Actions>(action:A,body:unknown={}):Promise<Actions[A]>{
 const session=token()
 if(!session)throw new TeamError('This sample has ended. Start a new one to continue.',401)
 const data=await request(action,body,session)
 if(action==='logout'&&token()===session)forgetSample()
 return data
}

// A sample may resume within this tab. Its credential never replaces the
// station session, appears in a URL, or enters the rendered application state.
export async function openSample():Promise<SampleSnapshot>{
 if(token())return sample('status')
 const {token:value,...initial}=await request('start',{},'') as Started
 if(!guest.test(value)||initial.user?.role!=='reviewer'||initial.items?.length!==3||
    !initial.items.every(item=>item.simulated)||!Number.isFinite(Date.parse(initial.expires)))
  throw new TeamError('The sample did not load all three simulations. Try again.',502)
 keep(value)
 return initial
}
