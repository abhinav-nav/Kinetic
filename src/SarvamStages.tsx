import {useState} from 'react'
import {ArrowDown,ArrowUpRight,AudioLines,ChevronRight,Download,Languages,ScanEye,Tags} from 'lucide-react'
import {languages} from './operatorLanguages.ts'
import {findPickOrder} from './pickOrder.ts'
import examples from '../operator/voice-tests.json'
import signal from './reviewSignals.json'

const stages=[
 ['105B','Label',Tags],
 ['Clef','Vision',ScanEye],
 ['Mayura','Translate',Languages],
 ['Samvaad','Voice',AudioLines]
] as const
export type Stage=typeof stages[number][0]
type Case=14|20

export function SarvamStages({stage,select}:{stage:Stage,select:(s:Stage)=>void}){
 return <div className="sv-bar">
  <h2 id="sarvam-title"><i/>Powered by <strong>Sarvam</strong></h2>
  <div role="group" aria-label="Inspect saved Sarvam results">
   {stages.map(([name,task,Icon])=><button key={name} aria-controls="sv-output" aria-pressed={stage===name}
    onClick={e=>{
     select(name)
     const section=e.currentTarget.closest('section')!
     if(matchMedia('(max-width: 820px)').matches&&section.getBoundingClientRect().top>90)
      section.scrollIntoView({block:'start',behavior:'instant'})
    }}><Icon size={16}/><span>{name}</span><small>{task}</small></button>)}
  </div>
  <a href="#sarvam-tools">All tools <ArrowDown size={14}/></a>
 </div>
}

export function Vision({id,jump}:{id:Case,jump:(n:number)=>void}){
 const {picks}=signal[id]
 return <>
  <div className="ev-quote">
   <span>Clef · Saved wrist observations</span>
   <h3>Which object did the arm pick up first?</h3>
  </div>
  <div className="sv-picks">
   {picks.map(({color,frame},i)=><button key={frame} onClick={()=>jump(frame)}>
    <small>0{i+1}</small><i data-color={color}/>{color==='red'?'Red cylinder':'Blue cube'}<span>F{frame}</span><ChevronRight size={16}/>
   </button>)}
  </div>
  <div className="ev-reason">
   <p>Choose a grip to pause both cameras at the frame Clef saw. The gripper trace marks when the fingers closed and opened.</p>
  </div>
 </>
}

export function Translation({id}:{id:Case}){
 const [lang,choose]=useState(languages[1])
 const result=findPickOrder(lang.code,lang.example)
 if(!result)return <p role="alert">No saved translation for this phrase.</p>
 const {matches,source,query}=result
 const match=matches.some(e=>e.id===id)
 function download(){
  const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)+'\n'],{type:'application/json'}))
  const link=document.createElement('a')
  link.href=url;link.download='Kinetic-UR5-picks-'+lang.code+'.json'
  link.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
 }
 return <>
  <div className="sv-language">
   <label>Mayura · Saved translation
    <select aria-label="Example language" value={lang.code} onChange={e=>choose(languages.find(l=>l.code===e.target.value)!)}>
     {languages.slice(1).map(l=><option key={l.code} value={l.code}>{l.name} · {l.native}</option>)}
    </select>
   </label>
   <p lang={lang.code}>{lang.example}</p>
   <small>{query.english}</small>
  </div>
  <div className="ev-reason" data-ok={match} role="status">
   <b><i/>{match?'Order matches · Red then blue':'Order differs · Blue then red'}</b>
   <p>{matches.length} of {source.episodes} training clips match this pick order. {matches.filter(e=>e.hold).length} remain on hold. The order alone can’t verify placement.</p>
  </div>
  <div className="ev-choices">
   <button onClick={download}><Download size={15}/>Download matches</button>
   <a href={'/review?episode='+id+'&sample='+lang.code+'#correction'}>Edit correction <ArrowUpRight size={15}/></a>
  </div>
 </>
}

export function Voice({id}:{id:Case}){
 return <>
  <div className="sv-voice">
   <span>Bulbul · Sample question</span>
   <audio key={id} controls preload="none" aria-label={'Spoken question for episode '+id} src={'/operator/question'+id+'.wav'}/>
  </div>
  <div className="sv-answer">
   <span>Samvaad · Saved text response</span>
   <p>“{examples[id].answer}”</p>
  </div>
  <div className="ev-choices">
   <a href={'/review?episode='+id+'#voice'}>Ask a live question <ArrowUpRight size={15}/></a>
  </div>
 </>
}
