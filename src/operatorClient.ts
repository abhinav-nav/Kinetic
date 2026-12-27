export function encode(f:File):Promise<string>{
 return new Promise((resolve,reject)=>{
  const r=new FileReader()
  r.onerror=()=>reject(Error('Could not open this file.'))
  r.onload=()=>resolve(String(r.result).split(',')[1])
  r.readAsDataURL(f)
 })
}
export const shared=Symbol('trial')
export type Access=string|typeof shared
export async function request<T>(key:Access,data:object):Promise<T>{
 if(!key)throw Error('This action needs a live connection. Choose one in Connections.')
 let r:Response
 try{
  r=await fetch('/api/operator',{method:'POST',redirect:'error',signal:AbortSignal.timeout(55000),
   credentials:'omit',cache:'no-store',headers:{'content-type':'application/json','x-kinetic':'1',...(key===shared?{'x-kinetic-access':'trial'}:{authorization:'Bearer '+key.trim()})},body:JSON.stringify(data)})
 }catch{throw Error('The connection ended. Check your network and provider usage before retrying.')}
 if(key===shared)window.dispatchEvent(new Event('kinetic-allowance'))
 const json=await r.json().catch(()=>null)
 if(!r.ok||!json)throw Error(json?.error||'The live service is unavailable. You can still review locally.')
 return json
}
