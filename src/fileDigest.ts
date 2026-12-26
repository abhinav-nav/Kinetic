export async function digest(bytes:ArrayBuffer){
 const raw=await crypto.subtle.digest('SHA-256',bytes)
 return Array.from(new Uint8Array(raw),b=>b.toString(16).padStart(2,'0')).join('')
}
