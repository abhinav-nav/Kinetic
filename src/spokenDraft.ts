export function proposedDraft(message:string){
 // Only isolate an explicit, complete draft. Keep review questions separate.
 const draft=message.trim().match(/^draft[.:]\s+(.+[.!])\s+please check the footage[.!]?$/i)?.[1]
 return draft&&draft.length<=240&&!/[\r\n<>]/.test(draft)?draft:null
}
