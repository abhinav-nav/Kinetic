import React, {useMemo,useState} from 'react'
import {ArrowRight, ChartNoAxesCombined, ChevronDown} from 'lucide-react'
import type {Take} from './archive.ts'
import {cap,time} from './domain.ts'
import {causes,insights,scopeOf,taskKey,type Cause,type Scope} from './insights.ts'
import './insights.css'

type Props={takes:Take[],select:(take:Take)=>void}
type View='all'|'losses'|'repeats'|'retries'|Cause
const id=(t:Take)=>t.id.slice(0,7).toUpperCase()
const frac=(n:number,d:number)=>d?n+' / '+d:'—'
const count=(n:number,s:string)=>n+' '+(n===1?s:s==='retry'?'retries':s+'s')
function Summary({takes,select,scope}:{scope:Scope}&Props){
  const [task,pick]=useState('')
  const [view,filter]=useState<View>('all')
  const [max,more]=useState(6)
  const [expanded,expand]=useState(false)
  const actualTask=task&&takes.some(t=>scopeOf(t)===scope&&taskKey(t)===task)?task:''
  const data=useMemo(()=>insights(takes,scope,actualTask),[takes,scope,actualTask])
  const name=scope==='recorded'?'recorded':'simulated'
  if(!data.total)return <p className="ki-empty">No {name} takes yet. {scope==='recorded'?'Camera captures and uploaded videos appear here. Built-in examples stay under Simulations.':'Save a replay or run a built-in test clip to see simulated results here.'}</p>
  const active=Object.hasOwn(causes,view)&&!data.groups.some(g=>view===g.cause)?'all':view
  const top=data.groups[0]
  const list=data.rows.filter(r=>{
    if(active==='losses')return !!r.loss.windows.length
    const family=data.family.get(r.take.id)
    if(active==='retries')return family?.first===r
    if(active==='repeats')return !!(r.cause&&family?.repeated.includes(r.cause))
    return active==='all'?!!r.cause:r.cause===active
  })
  const change=(next:View)=>{filter(next);more(6);expand(true)}
  return <>
    {actualTask&&!expanded&&<div className="ki-filters"><span>{cap(actualTask)}</span><button className="ki-clear" onClick={()=>{pick('');filter('all')}}>Clear transfer</button></div>}
    <div className="ki-strip">
      <div><small>AWAITING REVIEW</small><b>{frac(data.pending,data.total)}</b><span>{data.accepted} accepted</span></div>
      <button onClick={()=>change('all')}><small>FLAGGED TAKES</small><b>{frac(data.flagged,data.total)}</b><span>{top?causes[top.cause][0]+' · '+top.rows.length:'No recorded failures'}</span></button>
      <button onClick={()=>change('retries')}><small>RETRIES RECOVERED</small><b>{frac(data.recovered,data.episodes.length)}</b><span>{data.episodes.length?count(data.repeated,'chain')+' with repeats':'No qualifying retries'}</span></button>
      <button onClick={()=>change('losses')}><small>VISIBILITY LOSS</small><b>{frac(data.lossTakes,data.total)}</b><span>{count(data.windowCount,'window')} · {time(data.lostMs)}</span></button>
    </div>
    <button type="button" className="ki-toggle" aria-expanded={expanded} onClick={()=>expand(!expanded)}>{expanded?'Hide':'Show'} failure analysis <ChevronDown size={15}/></button>
    {expanded&&<div className="ki-report">
      <div className="ki-filters">
        <select value={actualTask} aria-label="Filter analysis by transfer" onChange={e=>{pick(e.target.value);change('all')}}>
          <option value="">All transfers</option>
          {data.tasks.map(x=><option key={x} value={x}>{cap(x)}</option>)}
        </select>
        <select value={active} aria-label="Filter analysis by issue" onChange={e=>change(e.target.value as View)}>
          <option value="all">All flagged takes ({data.flagged})</option>
          <option value="retries">Retry chains ({data.episodes.length})</option>
          <option value="repeats">Repeated failures</option>
          <option value="losses">Any visibility loss ({data.lossTakes})</option>
          {data.groups.map(g=><option key={g.cause} value={g.cause}>{causes[g.cause][0]} ({g.rows.length})</option>)}
        </select>
        {actualTask&&<button className="ki-clear" onClick={()=>{pick('');change('all')}}>Clear transfer</button>}
      </div>
      <div className="ki-grid">
        <div className="ki-chart">
          <h3>Primary findings</h3>
          {data.groups.map(g=><button key={g.cause} className={active===g.cause?'chosen':''} aria-pressed={active===g.cause}
            onClick={()=>change(active===g.cause?'all':g.cause)}>
              <span>{causes[g.cause][0]}{g.repeated>0&&<em>{g.repeated} recurring</em>}</span>
              <b>{g.rows.length}</b><span className="ki-bar"><i style={{width:g.rows.length/data.total*100+'%'}}/></span>
          </button>)}
          {!top&&<p>No flagged attempts in this set.</p>}
          <p>Each flagged take counts once. Bars show its category’s share of {count(data.total,name+' take')}. “Recurring” counts chains with the same finding at least twice.</p>
        </div>
        <div className="ki-links">
          <h3>{active==='all'?'Flagged evidence':active==='losses'?'Visibility gaps':active==='retries'?'Originals and recovery':active==='repeats'?'Recurring evidence':causes[active][0]}</h3>
          <p>{active==='losses'
            ?'Missing detections can come from hand coverage, lighting or tracking error. Inspect the earliest loss window.'
            :active==='retries'?'Only an accepted retry for the same transfer resolves an original failure. Multiple attempts count as one chain.'
            :active==='repeats'?'Check the setup before asking for another retry. Compare the first and latest failures in the chain.'
            :active==='all'?(top?'Start with '+causes[top.cause][0].toLowerCase()+'. '+causes[top.cause][1]:'No action required.')
            :causes[active][1]}</p>
          {list.slice(0,max).map(({take,loss,cause})=>{
            const episode=data.family.get(take.id)
            const latest=episode?.attempts.slice(1).sort((a,b)=>b.take.created.localeCompare(a.take.created))[0]?.take
            const window=loss.windows[0]
            const stamp=active==='losses'&&window?time(window.from)+' – '+time(window.to):time(take.result.onset)
            return <div key={take.id} className="ki-item">
              <button className="ki-visit" onClick={()=>select(take)}>
                <span><b>{id(take)} · {cap(taskKey(take))}</b>
                <span>{active==='losses'?count(loss.windows.length,'gap'):cause?causes[cause][0]:'Reviewed'} · {stamp} · {take.review}</span></span>
                <ArrowRight size={16}/>
              </button>
              {episode&&<div className="ki-related">
                {take.id!==episode.first.take.id&&<button onClick={()=>select(episode.first.take)}>Original {id(episode.first.take)}</button>}
                <span>{count(episode.attempts.length-1,'retry')}</span>
                {active==='retries'&&latest&&latest.id!==episode.recoveredBy?.id&&<button onClick={()=>select(latest)}>Latest {id(latest)}</button>}
                {episode.recoveredBy?<button onClick={()=>select(episode.recoveredBy!)}>Recovered · {id(episode.recoveredBy)}</button>:<span>Unresolved</span>}
              </div>}
            </div>
          })}
          {!list.length&&<p>No matching records.</p>}
          {list.length>max&&<button className="ki-clear" onClick={()=>more(max+6)}>Show more · {list.length-max} remaining</button>}
        </div>
      </div>
      <p className="ki-note">Analysis uses saved {name} takes across all review states. Visibility loss lasts from a missing sample to the next observation, up to the first decision. We counted {time(data.lostMs)} of {time(data.observedMs)} sampled time. Clock gaps excluded {time(data.unknownMs)}. {data.unlinked>0&&count(data.unlinked,'retry link')+' omitted from recovery because the original is missing, inconsistent or outside this selection.'}</p>
    </div>}
  </>
}

export function ReviewInsights({takes,select}:Props){
  const n=takes.filter(t=>scopeOf(t)==='recorded').length
  const [scope,choose]=useState<Scope>(n||!takes.length?'recorded':'simulated')
  return <section className="ki" aria-label="Review insights">
    <div className="ki-head">
      <h3><ChartNoAxesCombined size={18}/> Queue insights</h3>
      <div className="switch">
        <button aria-pressed={scope==='recorded'} className={scope==='recorded'?'selected':''} onClick={()=>choose('recorded')}>Camera + uploads · {n}</button>
        <button aria-pressed={scope==='simulated'} className={scope==='simulated'?'selected':''} onClick={()=>choose('simulated')}>Simulations · {takes.length-n}</button>
      </div>
    </div>
    <Summary key={scope} scope={scope} takes={takes} select={select}/>
  </section>
}
