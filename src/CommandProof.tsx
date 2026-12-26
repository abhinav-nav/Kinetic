import React,{useState} from 'react'
import {AudioLines,MessageSquareText} from 'lucide-react'
import {cap,type Command,type Word} from './domain.ts'
import {alignedWords,quality,spokenSlots,timedWords} from './voiceTrace.ts'
import fixture from './fixture.json'
import './commandProof.css'

const interval=(start:number,end:number)=>start.toFixed(3)+'–'+end.toFixed(3)+' s'

// alignedWords establishes token identity, even when the provider leaves out
// punctuation. Anchor each provider interval to the submitted text itself.
function spans(text:string,words:Word[]){
 const tokens=/[\p{L}\p{M}\p{N}]+/gu
 const source=[...text.matchAll(tokens)]
 let cursor=0
 return words.flatMap((word,i)=>{
  const count=word.text.match(tokens)?.length??0
  if(!count)return []
  const first=source[cursor],last=source[cursor+count-1]
  cursor+=count
  if(!first||!last||word.start===null||word.end===null)return []
  const from=first.index,to=last.index+last[0].length
  return [{i,from,to,label:text.slice(from,to),at:interval(word.start,word.end)}]
 })
}

function Speech({cmd,sample}:{cmd:Command,sample:boolean}){
 const [selected,choose]=useState(-1)
 // Older saved commands have word times but no waveform or duration.
 const words=timedWords(alignedWords(cmd),cmd.speech?.samples??Infinity)
 const slots=spokenSlots({...cmd,words})
 const pieces=spans(cmd.text,words)
 const chosen=pieces.find(p=>p.i===selected)
 const speech=!!(cmd.speech||cmd.words?.length)
 const warning=cmd.speech&&quality(cmd.speech)
 const heading=sample?'Saved Sarvam example':'Submitted Sarvam instruction'
 const lead=sample?'Separate from this take. Saaras v4 transcribed synthetic Bulbul speech.':
  speech?'Saaras v4 transcript.':''
 const phrases=cmd.evidence?.map(q=>q.trim()).filter(q=>q&&cmd.text.toLowerCase().includes(q.toLowerCase()))
 const check=cmd.check
 return <section className="kcp" aria-label={heading}>
  <h3>{speech?<AudioLines size={17}/>:<MessageSquareText size={17}/>} {heading}</h3>
  {speech&&<p className="kcp-note">{lead} {pieces.length?'Speech and motion use separate clocks.':'Word times could not be aligned.'}</p>}
  <p className="kcp-transcript" dir="auto">
   {pieces.map((part,index)=>{
    const color=slots.find(slot=>slot.i===part.i)?.color
    return <React.Fragment key={part.i}>
     {cmd.text.slice(index?pieces[index-1].to:0,part.from)}
     <button type="button" data-color={color} title={part.at+' · speech clock'}
      aria-label={part.label+' · '+part.at+' on the speech clock'} aria-pressed={part.i===selected}
      onClick={()=>choose(part.i===selected?-1:part.i)}>{part.label}</button>
    </React.Fragment>
   })}
   {cmd.text.slice(pieces.at(-1)?.to??0)}
  </p>
  {pieces.length>0&&<output className="kcp-time" aria-live="polite">
    {chosen?<><bdi>{chosen.label}</bdi> · {chosen.at}</>:'Select an underlined word for its time.'}
  </output>}
  {cmd.gloss&&<p className="kcp-gloss"><strong>Mayura</strong> <bdi>{cmd.gloss}</bdi></p>}
  {cmd.task&&<dl className="kcp-slots">
   {[cmd.task.object,cmd.task.bin].map((color,i)=>{
    const slot=slots.find(x=>x.color===color)
    const piece=slot&&pieces.find(x=>x.i===slot.i)
    return <div key={color} data-color={color}>
     <dt><i aria-hidden="true"/>{cap(color)} {i?'bin':'block'}</dt>
     <dd>{piece?<><bdi>{piece.label}</bdi> <span>{piece.at}</span></>:speech?'No unique timing':'Text only'}</dd>
    </div>
   })}
  </dl>}
  {!!phrases?.length&&<p className="kcp-source"><strong>105B phrases</strong> {phrases.map((text,i)=>
   <React.Fragment key={i}>{i>0?' · ':''}“<bdi>{text}</bdi>”</React.Fragment>)}</p>}
  {check&&<details className="kcp-prism" data-choice={check.choice} open={check.choice!=='supported'}>
    <summary>Prism · {cap(check.choice)} <span>Text check</span></summary>
    <p>These uncalibrated scores measure agreement with the proposed instruction. Motion is checked separately.</p>
    <dl>{(['supported','contradicted','unclear'] as const).map(key=>
     <div key={key}><dt>{cap(key)}</dt><dd>{check.probabilities[key].toFixed(3)}</dd></div>)}</dl>
   </details>}
  {cmd.warning&&<p className="kcp-warning">{cmd.warning}</p>}
  {warning&&<p className="kcp-warning">{warning}</p>}
 </section>
}

// Seeking the motion player does not change the submitted instruction.
export const CommandProof=React.memo(function CommandProof({command,sample}:{command:Command,sample:boolean}){
 if(sample){
  if(!command.task||command.task.object!==fixture.task.object||command.task.bin!==fixture.task.bin)return null
  return <Speech key="example" sample cmd={{...fixture,source:'Sarvam',task:command.task}}/>
 }
 if(command.source!=='Sarvam')return null
 return <Speech key={command.text} sample={false} cmd={command}/>
})
