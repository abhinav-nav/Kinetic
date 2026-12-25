import {writeFileSync} from 'node:fs'
import {interpret,configured} from '../server/sarvam.ts'
import {localCommand,type Task} from '../src/domain.ts'
if(!configured||!process.argv.includes('--use-credits'))throw Error('Explicit --use-credits and a configured key required')
const red:Task={object:'red',bin:'blue'},green:Task={object:'green',bin:'gold'}
const cases:[string,Task|null][]=[
 ['Move the red block to blue.',red],['Put green in gold.',green],
 ['लाल ब्लॉक नीले डिब्बे में रखो।',red],['हरा ब्लॉक सुनहरे डिब्बे में रखो।',green],
 ['Lal block neele dibbe mein rakho.',red],['Green वाला gold bin में डालो।',green],
 ['Green नहीं, red को blue में डालो।',red],['Red नहीं, green को gold में रखो।',green],
 ['Move that one over there.',null],['लाल ब्लॉक उठाओ।',null],
 ['Do not move the red block into blue.',null],['Put red in blue and then green in gold.',null]
]
const rows=[]
for(const [text,expected] of cases){
 const original=localCommand(text).task
 try{
  const info=await interpret(text)
  rows.push({text,expected,local:original,model:info.task,check:info.check?.choice||null,parseMs:info.parseMs,checkMs:info.check?.ms??null,glossShown:Boolean(info.gloss),failure:false})
 }catch{rows.push({text,expected,local:original,model:null,check:null,parseMs:null,checkMs:null,glossShown:false,failure:true})}
}
const result={date:new Date().toISOString(),rows}
writeFileSync('public/language.json',JSON.stringify(result,null,2)+'\n')
console.log('Recorded',rows.length,'prompts,',rows.filter(r=>r.failure).length,'failed calls.')
