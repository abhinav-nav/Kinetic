import React from 'react'
import {cap,type Command} from './domain.ts'
import {alignedWords,quality,rate,spokenSlots,type LiveLevel} from './voiceTrace.ts'
import './voice.css'

export function LiveLevelBar({value}:{value:LiveLevel|null}){
 const level=value?.level??-96,elapsed=(value?.samples??0)/rate
 return <div className="mic-level">
  <div className="row"><small>MIC INPUT</small><span>{elapsed.toFixed(1)} / 11 s</span></div>
  <div className="mic-scale" role="meter" aria-label="Microphone level in dBFS" aria-valuemin={-96} aria-valuemax={0} aria-valuenow={level}>
   <i style={{width:Math.max(0,(level+60)/60*100)+'%'}}/>
  </div>
  <p>{elapsed>=9?'Finish now to avoid the cutoff.':value&&value.peak===0?'Near full scale. Move back from the microphone.':
    value&&elapsed>.6&&value.peak< -45?'Very quiet. Check the microphone.':'Finish speaking when the instruction is complete.'}</p>
 </div>
}

export function SpeechEvidence({cmd,active=-1}:{cmd:Command,active?:number}){
 const trace=cmd.speech,words=alignedWords(cmd),slots=spokenSlots(cmd)
 if(!trace&&!cmd.words?.length)return null
 const selected=words[active]
 const flags=trace&&quality(trace)
 const duration=trace?trace.samples/rate:0
 const count=words.filter(w=>w.start!==null&&w.end!==null).length
 return <details className="speech-proof" open={!!flags||active>=0}>
  <summary>Speech timing · {trace?duration.toFixed(2)+' s · ':''}{count} timed words</summary>
  {trace&&<>
   <div className="speech-bars" aria-label="RMS audio levels in consecutive intervals up to 100 milliseconds" role="img">
    {trace.levels.map((db,i)=>{
     const at=i/10,until=Math.min(at+.1,duration)
     const on=selected?.start!=null&&selected?.end!=null&&selected.start<until&&selected.end>at
     return <i key={i} className={on?'selected':''} style={{height:Math.max(6,(db+60)/60*100)+'%',flexGrow:until-at}}
       title={at.toFixed(1)+' s · '+db+' dBFS'}/>
    })}
   </div>
   <p>{trace.samples.toLocaleString()} samples · 16 kHz · {trace.levels.length} packets<br/>
    Peak {trace.peakDb} dBFS · {trace.finalMs} ms to final text</p>
   {flags&&<p className="caution">{flags}</p>}
  </>}
  {slots.map(s=><div key={s.color} className="speech-slot"><strong>{cap(s.color)} · {words[s.i].text}</strong>
   <span>{s.start.toFixed(3)} – {s.end.toFixed(3)} s</span></div>)}
  <p>{words.length?'Times use the speech clock. Only uniquely matched colors are listed.':'Transcript and word timings could not be aligned.'} {trace?'Audio is not stored.':''}</p>
 </details>
}
