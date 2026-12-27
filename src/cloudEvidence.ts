import manifest from '../studio/reference/decisions.json'

const reference='hf:'+manifest.dataset+'@'+manifest.revision

// Episode numbers alone are not stable across dataset revisions.
export function cameraReference(snapshot:string,id:number,frames:number){
 if(snapshot!==reference||!manifest.split.train.includes(id))return
 return manifest.episodes.find(ep=>ep.id===id&&ep.frames===frames)
}

export async function digestOf(bytes:ArrayBuffer){
 const hash=await crypto.subtle.digest('SHA-256',bytes)
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
}

export async function matchesRecording(bytes:ArrayBuffer,expected:string){
 return expected.length===64&&await digestOf(bytes)===expected
}
