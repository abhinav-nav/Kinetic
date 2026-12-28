import {useState} from 'react'
import {ArrowUpRight,ChevronDown,Download} from 'lucide-react'
import {aggregate,aloha,alohaCSV,summary} from './aloha.ts'
const signed=(v:number)=>(v>0?'+':'')+v.toFixed(2)+'%'
const pretty=(n:number)=>n.toLocaleString('en-US')
const git='https://github.com/abhinav-nav/Kinetic/blob/main/studio/reference/ALOHA.md'
export function AlohaStudy(){
 const [which,select]=useState(0),[fold,show]=useState(-1)
 const task=aloha[which],part=task.folds[fold]
 const selected=part?summary(part.runs):task
 const scale=Math.max(2,...aloha.flatMap(t=>t.folds.map(f=>summary(f.runs).highDelta)))
 return <section id="aloha" className="ev-study al-study">
  <div className="ev-kicker">Independent check &nbsp; / &nbsp; ALOHA · Two arms · 50 Hz</div>
  <h2>Should we cut the sharpest movements?</h2>
  <p className="ev-lede">We removed the four training clips with the sharpest changes in motor commands, about 10% of each training set. Prediction error rose in <b>{aggregate.worse} of {aggregate.n} runs</b>. We also tried removing the same number of clips at random.</p>
  <div className="al-frame">
   <div className="al-tabs" role="group" aria-label="ALOHA task">{aloha.map((t,i)=><button key={t.task} aria-pressed={which===i}
    onClick={()=>{select(i);show(-1)}}><b>{t.task}</b><span>{signed(t.highDelta)}</span></button>)}</div>
   <div className="al-body">
    <div className="al-scores" aria-live="polite">
     <span className="ev-micro">{task.task} · {part?'Fold '+(fold+1):'All five folds'}</span>
     <h3>{selected.worse} of {selected.n} runs got worse</h3>
     <p>Mean normalized error · lower is better</p>
     {([['Keep all',selected.full,0],['Remove sharp changes',selected.high,selected.highDelta],['Remove at random',selected.random,selected.randomDelta]] as const).map(([label,v,d],i)=>
      <div key={label} className="al-row"><span>{label}</span><code>{v.toFixed(6)}</code><b data-up={d>0}>{i?signed(d):'Base'}</b></div>)}
    </div>
    <div className="al-right">
     <p>Change in error after removing sharp movements</p>
     <div className="al-folds">{task.folds.map((f,i)=>{
      const v=summary(f.runs).highDelta
      return <button key={i} aria-pressed={fold===i} onClick={()=>show(fold===i?-1:i)} aria-label={'Fold '+(i+1)+' '+signed(v)}>
       <span><i data-up={v>0} style={{height:Math.max(3,Math.abs(v)/scale*69)+'%'}}/></span>
       <b>{signed(v)}</b><em>Fold {i+1}</em></button>
     })}</div>
     <button className="al-reset" disabled={!part} onClick={()=>show(-1)}>{part?'Show all folds':'Select a fold to inspect its scores'}</button>
    </div>
   </div>
  </div>
  <p className="al-source">{pretty(aggregate.frames)} frames · {aggregate.episodes} episodes · 14 action channels · {aloha.map((a,i)=><span key={a.task}>{i!==0?' / ':''}<a href={'https://huggingface.co/datasets/'+a.dataset+'/tree/'+a.revision}>{a.task} ↗</a></span>)}</p>
  <details className="ev-facts"><summary>What did we control for? <ChevronDown size={18}/></summary>
   <p>We split each task into five blocks of complete episodes. Each block served once as validation. Each training set excluded four episodes selected by the 95th percentile of normalized command acceleration, or four chosen at random. The two filters used equal frame counts. Both were compared with keeping every training episode.</p>
   <p>Three seeds per fold, six epochs and no trimming. Folds share training data. Each fold uses a single random subset. This study tests an automatic motion filter on public LeRobot recordings, independently of the Sarvam label review. It cannot establish physical success or tell us which clips are unsafe.</p>
  </details>
  <div className="ev-resources"><a download="Kinetic-ALOHA-45-runs.csv" href={'data:text/csv;charset=utf-8,'+encodeURIComponent(alohaCSV)}><Download size={17}/> Download 45 runs</a><a href={git}>Reproduce on CPU <ArrowUpRight size={16}/></a></div>
 </section>
}
