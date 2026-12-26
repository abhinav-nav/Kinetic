import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'

// Both station intake and offline release verification must recognize the
// same three bundled demonstration files. The portable sample has no intake.
export function demoHashes(){
 return new Set(['clean','bump','detour'].map(name=>{
  const bytes=readFileSync(new URL('../src/clips/'+name+'.mp4',import.meta.url))
  return createHash('sha256').update(bytes).digest('hex')
 }))
}
