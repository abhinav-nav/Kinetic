// Only the explicitly linked hosted trainer reads decisions. A file:// copy
// must work with storage completely disabled, including after a user download.
const referenceData=/*REFERENCE*/
const hosted=/^https?:$/.test(location.protocol)&&/^\/train(?:\.html)?\/?$/.test(location.pathname)
const useReview=hosted&&new URLSearchParams(location.search).get('review')==='1'
const storageKey='kinetic.review.v1'
const number=n=>n.toLocaleString('en-US')
let reviewedInput='',reviewReady=false

function reviewPlan(raw){
 if(!raw)throw Error('No local decisions found. Save a training decision in Review on this browser first.')
 if(raw.length>200000)throw Error('The local review exceeds the size limit.')
 let data
 try{data=JSON.parse(raw)}catch{throw Error('The local review could not be read.')}
 const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k))
 if(!exact(data,['version','dataset','telemetrySHA256','decisions'])||data.version!==1||
    data.dataset!==referenceData.dataset||data.telemetrySHA256!==referenceData.telemetrySHA256)
  throw Error('The local review does not match this UR5 dataset version.')
 const train=referenceData.training,choices=data.decisions
 if(!Array.isArray(choices)||choices.length<1||choices.length>train.length)
  throw Error('Save between 1 and '+train.length+' training decisions in Review.')
 const overrides=new Map()
 for(const item of choices){
  if(!exact(item,['id','action','instruction','source','reason'])||!['keep','hold'].includes(item.action))
   throw Error('A local review decision is incomplete.')
  if(!train.some(([id])=>id===item.id)||overrides.has(item.id))
   throw Error('Only unique training episode IDs can be reviewed. Validation stays fixed.')
  for(const [key,limit] of [['instruction',500],['source',80],['reason',240]]){
   if(typeof item[key]!=='string'||item[key].length>limit||
      /[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(item[key]))
    throw Error('Check the length and characters in the local review text.')
  }
  overrides.set(item.id,item)
 }
 const held=[],added=[],restored=[]
 let frames=0,saved=0
 for(const [id,size,flag] of train){
  const choice=overrides.get(id)
  const exclude=choice?choice.action==='hold':flag
  if(flag)saved++
  if(exclude)held.push(id)
  else frames+=size
  if(exclude&&!flag)added.push(id)
  if(!exclude&&flag)restored.push(id)
 }
 if(!frames)throw Error('Keep at least one training episode before fitting the policy.')
 return {choices,held,added,restored,frames,saved,kept:train.length-held.length}
}

function readLocalReview(){
 try{return localStorage.getItem(storageKey)}
 catch{throw Error('This browser blocks local review storage. Open the saved run or allow local storage on this site.')}
}

function reviewError(msg){
 reviewReady=false
 reviewedInput=''
 el('reference').disabled=true
 el('reviewWarning').textContent=msg
 el('reviewWarning').hidden=false
 el('reviewPlan').hidden=true
}

function setupReview(){
 el('openReview').hidden=!hosted
 if(!useReview)return
 el('holds').parentElement.hidden=true
 el('human').hidden=false
 el('reference').textContent='Train with my review →'
 el('explanation').textContent='Saved Sarvam decisions are the starting point. Your choices change only which training episodes the curated policy uses.'
 el('labelOrigin').textContent='SAVED EVIDENCE  /  YOUR REVIEW'
 try{
  const raw=readLocalReview(),plan=reviewPlan(raw)
  const n=plan.choices.length
  el('origin').textContent=n+' local decision'+(n===1?'':'s')+' · '+referenceData.dataset
  el('impact').textContent=plan.saved+' saved holds → '+plan.held.length+' now · '+plan.kept+' episodes · '+number(plan.frames)+' frames before trimming repeats'
  el('changes').textContent='New holds '+(plan.added.join(', ')||'none')+' · Restored '+(plan.restored.join(', ')||'none')+'. The unfiltered fit keeps all 43 training episodes.'
  const list=el('decisionList')
  for(const item of plan.choices){
   const row=document.createElement('li')
   const label=document.createElement('strong')
   label.textContent='Episode '+item.id+' · '+(item.action==='hold'?'Hold':'Keep')
   row.append(label,document.createElement('br'),item.instruction||'No instruction recorded.')
   if(item.source||item.reason)row.append(document.createElement('br'),[item.source,item.reason].filter(Boolean).join(' · '))
   list.append(row)
  }
  el('reviewPlan').hidden=false
  reviewedInput=raw
  reviewReady=true
 }catch(e){reviewError(e.message)}
}

function reviewForRun(){
 if(!useReview)return ''
 if(!reviewReady||readLocalReview()!==reviewedInput){
  const msg='Review changed. Reload this page to check the current choices before training.'
  reviewError(msg)
  throw Error(msg)
 }
 return reviewedInput
}
setupReview()
