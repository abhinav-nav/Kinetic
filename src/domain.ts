export type Block = 'red'|'green'
export type Bin = 'blue'|'gold'
export type Task = {object:Block,bin:Bin}
export type Word = {text:string,start:number|null,end:number|null}
export type Command = {text:string,task:Task|null,source:'Sarvam'|'Local'|'Fixture',gloss?:string,words?:Word[],evidence?:string[],warning?:string}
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
 const words=text.toLowerCase().split(/[^\p{L}\p{M}]+/u)
 return (Object.keys(aliases) as (Block|Bin)[]).filter(k=>aliases[k].some(x=>words.includes(x)))
}
export function localCommand(text:string):Command{
 const ids=mentioned(text), object=ids.find((x):x is Block=>x==='red'||x==='green'),bin=ids.find((x):x is Bin=>x==='blue'||x==='gold')
 const ambiguous=/\b(not|no|never|don't|instead|or|except|without|avoid|then|and|nahi|mat)\b|नहीं|मत|या |और |फिर /iu.test(text)
 return {text,task:!ambiguous&&ids.length===2&&object&&bin?{object,bin}:null,source:'Local'}
}
export const time=(ms:number)=>(ms/1000).toFixed(2)+'s'
export const cap=(s:string)=>s[0].toUpperCase()+s.slice(1)

