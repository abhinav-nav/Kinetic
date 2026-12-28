import {useEffect,useState} from 'react'
export type Trial={voice:number,actions:number,expires:number}
export function useTrial(enabled=true){
 return useTrialStatus(enabled).trial
}
export function useTrialStatus(enabled=true){
 const [checking,setChecking]=useState(enabled)
 const [info,set]=useState<Trial|null>(null)
 useEffect(()=>{
  if(!enabled)return
  setChecking(true)
  let alive=true,revision=0
  async function refresh(){
   const id=++revision
   try{
    const r=await fetch('/api/operator',{credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(9500)})
    if(!r.ok)throw Error()
    const x=(await r.json()).trial
    if(alive&&id===revision)set(x&&Number.isInteger(x.voice)&&Number.isInteger(x.actions)&&x.expires>Date.now()?x:null)
   }catch{if(alive&&id===revision)set(null)}
   finally{if(alive&&id===revision)setChecking(false)}
  }
  void refresh()
  window.addEventListener('kinetic-allowance',refresh)
  return ()=>{alive=false;window.removeEventListener('kinetic-allowance',refresh)}
 },[enabled])
 return {trial:enabled?info:null,checking:enabled&&checking}
}
