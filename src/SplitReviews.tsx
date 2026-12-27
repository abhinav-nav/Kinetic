import {useMemo} from 'react'
import {ArrowRight,Check,ChevronRight} from 'lucide-react'
import type {ForecastCase} from './Forecast.tsx'
import type {Dataset} from './desk.ts'
import {reviewPlan,type Goal,type Suggestion} from './splitPlanner.ts'
import type {WindowShape} from './actionWindows.ts'
import './splitReviews.css'

export type Visit={target:Pick<Suggestion,'n'|'episode'|'camera'|'frame'>&{split:Suggestion['split']|'omit'},back:()=>void,
 start?:{semantic:boolean},check?:{subject:number,semantic:boolean},overlap?:{episode:number,split:'train'|'validation',semantic:boolean},
 grip?:{label:string,pending:boolean},wrist?:{subject:number,score:number},forecast?:ForecastCase,checks?:Dataset['checks'],cameraRun?:{view:string,first:number}}
const num=(n:number)=>n.toLocaleString('en-US')
const roles={return:'returns',place:'placements',motion:'motion'}

export function WindowSettings({shape,change}:{shape:WindowShape,change:(next:WindowShape)=>void}){
 return <div className="split-shape">
  <label>State history<select value={shape.history} onChange={e=>change({...shape,history:+e.target.value})}>{Array.from(new Set([1,2,4,8,shape.history])).sort((a,b)=>a-b).map(n=><option key={n} value={n}>{n}</option>)}</select></label>
  <label>Action steps<select value={shape.horizon} onChange={e=>change({...shape,horizon:+e.target.value})}>{Array.from(new Set([1,8,16,32,50,64,shape.horizon])).sort((a,b)=>a-b).map(n=><option key={n} value={n}>{n}</option>)}</select></label>
 </div>
}

type Props={data:Dataset,goal:Goal,select:(g:Goal)=>void,shape:WindowShape,change:(s:WindowShape)=>void,
 trim:boolean,open:(s:Suggestion)=>void,exportView:()=>void}
export function SplitReviews({data,goal,select,shape,change,trim,open,exportView}:Props){
 const {history,horizon}=shape
 const plan=useMemo(()=>reviewPlan(data,{history,horizon},trim,goal),[data,history,horizon,trim,goal])
 const {meters,suggestions,complete,blocked,unit,rows,projected,absent,coverage}=plan
 const study=goal==='study',ur5=data.field!.pack.robot==='ur5'
 const count=suggestions.length
 const split=coverage.validationOnly.length
 return <section className="sr-panel" aria-label="Review plan">
  <div className="sr-goal">
   <label>Diagnostic<select aria-label="Diagnostic" value={goal} onChange={e=>select(e.target.value==='study'?'study':'forecast')}>
    <option value="forecast">Motion forecast</option>
    {ur5&&<option value="study">Grip study</option>}
   </select></label>
   <WindowSettings shape={shape} change={change}/>
  </div>
  {horizon<2?<p role="status">Choose at least two action steps to predict a future command.</p>:<>
   <div className="sr-meter">
    <div><b>Confirmed {unit}</b><span>Current / needed</span></div>
    {meters.map(t=><div key={t.split+t.role} data-done={t.current>=t.need}>
     <span>{t.split==='train'?'Train':'Validation'} · {roles[t.role]}</span>
     <div className="sr-slots" aria-hidden="true">{Array.from({length:t.need},(_,i)=>
      <i key={i} data-fill={i<t.current?'current':i<t.available?'open':'missing'}/>)}</div>
     <b>{t.current} / {t.need}</b>
    </div>)}
   </div>
   <div className="sr-next" aria-live="polite">
    <b>{complete?<><Check/>Window requirements met</>:count?count+(count===1?' review suggested':' reviews suggested'):'No eligible reviews left'}</b>
    {count>0&&<span>{num(rows)} → {num(projected)} rows if confirmed</span>}
   </div>
   {blocked&&<div className="sr-block"><b>Too few eligible {unit}</b>
    {meters.filter(t=>t.available<t.need).map(t=><div key={t.split+t.role}>{t.split==='train'?'Train':'Validation'} · {roles[t.role]} · {t.available} of {t.need} available</div>)}
    <div>Try fewer steps or add independent recordings. Held and excluded episodes stay out.</div>
   </div>}
   {suggestions.map(s=><button className="sr-row" key={s.episode} onClick={()=>open(s)} aria-label={'Review episode '+s.episode+' for '+s.split}>
    <span className="sr-number">Ep {s.episode}</span>
    <span><b>{s.split==='train'?'Train':'Validation'} · {s.windows.map(w=>w.role).join(' + ')}</b>
     <span>Wrist F{s.frame} · {num(s.rows)} rows</span></span>
    <ChevronRight/>
   </button>)}
   {complete?<p>Run <code>python3 forecast.py .{study?' --grip-study':''}</code> after extracting the ZIP. Each fit still needs varied motion in every target channel.</p>:
    count>0&&<p>Inspect each proposal before deciding. The plan updates if you confirm, flag or exclude it.</p>}
   {split>0&&<details className="sr-phrases">
    <summary>{split} validation {split===1?'instruction is':'instructions are'} missing from train</summary>
    {coverage.validationOnly.map(g=>{
     const match=plan.matches.get(g.instruction)
     return <div key={g.instruction}><b>{g.instruction}</b>
      {match?<button onClick={()=>open(match)}>Inspect train match · Ep {match.episode} <ChevronRight/></button>:
       <span>{absent.includes(g)?'No eligible train match. Keep this task marked as unseen.':'No matching train episode has a full window at this size.'}</span>}
     </div>
    })}
   </details>}
   <details className="sr-method"><summary>How these reviews were chosen</summary>
    <p>Each usable window needs a previous command, {history} recorded state {history===1?'frame':'frames'} and {horizon} action steps without padding.{study?' All targets must stay inside one grip. Two training sources per verb allow a recording to be left out.':''} {trim?'Stationary edges are trimmed.':'All recorded edges are retained.'}</p>
    <p>Each source counts once per requirement. The plan uses the fewest new reviews that cover the available gaps. Ties follow recording order. Forecast errors and model scores do not rank candidates.</p>
    {!!count&&<div className="sr-counts"><b>Usable windows at offset +{horizon-1}</b>
     {suggestions.map(s=><div key={s.episode}>Ep {s.episode} · {s.windows.map(w=>w.anchors+' '+w.role+' (wrist F'+w.frame+')').join(' · ')}</div>)}
    </div>}
    {unit!=='recordings'&&<p>Some source IDs are missing. Episode IDs stand in for those recordings. Check for shared runs before evaluating.</p>}
   </details>
  </>}
  <button className="sr-export" onClick={exportView}>View confirmed split <ArrowRight/></button>
  <div className="sr-note">Training labels and NumPy arrays · No draft episodes</div>
 </section>
}
