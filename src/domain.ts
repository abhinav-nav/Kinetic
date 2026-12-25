export type Block = 'red'|'green'
export type Bin = 'blue'|'gold'
export type Task = {object:Block,bin:Bin}
export type Word = {text:string,start:number|null,end:number|null}
export type Check = {choice:'supported'|'contradicted'|'unclear',probabilities:Record<'supported'|'contradicted'|'unclear',number>,ms:number}
export type Command = {speech?:import('./voiceTrace.ts').VoiceTrace,check?:Check,parseMs?:number,text:string,task:Task|null,source:'Sarvam'|'Local'|'Fixture',gloss?:string,words?:Word[],evidence?:string[],warning?:string}
export type Status = 'waiting'|'running'|'ready'|'block'|'bin'|'review'
export type Outcome = Exclude<Status,'waiting'|'running'>
export const titles:Record<Status,string>={waiting:'Checking start',running:'Tracking motion',ready:'Ready for review',block:'Wrong block moved',bin:'Wrong destination',review:'Needs review'}
export const other=(b:Block):Block=>b==='red'?'green':'red'
export const opposite=(b:Bin):Bin=>b==='blue'?'gold':'blue'
export function cue(t:Task,s:Outcome,lang:'hi-IN'|'en-IN'){
 const block=t.object==='red'?'लाल':'हरा',bin=t.bin==='blue'?'नीले':'सुनहरे'
 return (lang==='hi-IN'?{
 block:'गलत ब्लॉक हिला है। उसे वापस रखें। अब '+block+' ब्लॉक उठाएँ।',bin:'ब्लॉक वापस रखें। फिर उसे '+bin+' डिब्बे में रखें।',review:'दोनों ब्लॉक कैमरे में दिखाएँ। फिर से शुरू करें।',ready:'रिकॉर्डिंग समीक्षा के लिए तैयार है।'
 }:{block:'Return the '+other(t.object)+' block. Move the '+t.object+' block instead.',bin:'Reset the block, then move it to the '+t.bin+' bin.',review:'Keep both blocks visible and try again.',ready:'Take ready for review.'})[s]
}
const aliases={red:['red','लाल','रेड','laal','lal'],green:['green','हरा','हरे','हरी','ग्रीन','hara','hare'],blue:['blue','नीला','नीले','नीली','ब्लू','neela','neele'],gold:['gold','golden','yellow','सुनहरा','सुनहरे','पीला','पीले','गोल्ड','गोल्डन','sunahre']}
export function mentioned(text:string){
 const words=text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)
 return (Object.keys(aliases) as (Block|Bin)[]).filter(k=>aliases[k].some(x=>words.includes(x)))
}
// Resolve only explicit local denials. A correction can contain both colors,
// so a verbatim quote by itself is insufficient evidence of the intended one.
export function deniedSlot(text:string,task:Task){
 const words=text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
 return words.some((word,i)=>{
  if(!aliases[task.object].includes(word)&&!aliases[task.bin].includes(word))return false
  let before=i-1,after=i+1
  if(['the','a'].includes(words[before]))before--
  if(['block','bin','ब्लॉक','डिब्बा','डिब्बे','वाला','waala','wala'].includes(words[after]))after++
  return words[before]==='not'||
   (words[before]==='of'&&words[before-1]==='instead')||
   (words[before]==='than'&&words[before-1]==='rather')||
   ['nahi','nahin','नहीं','नही'].includes(words[after])
 })
}
export function localCommand(text:string):Command{
 const ids=mentioned(text), object=ids.find((x):x is Block=>x==='red'||x==='green'),bin=ids.find((x):x is Bin=>x==='blue'||x==='gold')
 const ambiguous=/\b(not|no|never|don't|instead|or|except|without|avoid|then|and|nahi|mat)\b|नहीं|मत|या |और |फिर /iu.test(text)
 return {text,task:!scopeIssue(text)&&!ambiguous&&ids.length===2&&object&&bin?{object,bin}:null,source:'Local'}
}
export const time=(ms:number)=>(ms/1000).toFixed(2)+'s'
export const cap=(s:string)=>s[0].toUpperCase()+s.slice(1)


// A language model can faithfully extract only the first clause of a longer
// instruction. Require the entire utterance to fit the one-transfer protocol.
export function scopeIssue(text:string):string|null{
 const slots=mentioned(text)
 const competing=(slots.includes('red')&&slots.includes('green'))||(slots.includes('blue')&&slots.includes('gold'))
 const correction=/\b(?:not|instead|rather|nahi|nahin|sorry|i mean)\b|नहीं|नही|बल्कि/iu.test(text)
 const sequence=/\b(?:and then|after that|followed by|next|secondly|phir|fir|uske baad)\b|फिर|उसके बाद|इसके बाद/iu.test(text)
 const list=/\b(?:and|or|both|also|aur|ya)\b|और|दोनों|(?:^|\s)या(?:\s|$)/iu.test(text)
 if(sequence||competing&&(list||!correction))return 'Use one transfer per take. Record each move separately.'
 if(!competing&&/\b(?:not|never|avoid|don['’]?t|nahi|nahin)\b|नहीं|नही|(?:^|\s)(?:मत|न)(?:\s|$)/iu.test(text))
  return 'A negative instruction needs a clear replacement. State the intended move.'
 if(/\b(?:do not|don.t|never|avoid|mat)\s+(?:move|put|place|pick|rakh|rakho|dalo|uthao)\b|मत\s+(?:रख|उठा|डाल)/iu.test(text))return 'A negative instruction cannot start a transfer. State the intended move.'
 return null
}
