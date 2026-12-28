import manifest from '../studio/reference/decisions.json'
export type Episode=typeof manifest.episodes[number]
export const trainEpisodes=manifest.episodes.filter(ep=>manifest.split.train.includes(ep.id))
export type Decision={id:number,action:'hold'|'keep',instruction:string,source:string,reason:string}
export const storageKey='kinetic.review.v1'
export const wrap=(decisions:Decision[])=>({version:1,dataset:manifest.dataset,telemetrySHA256:manifest.telemetrySHA256,decisions})
function clean(v:unknown,n:number){return typeof v==='string'&&v.length<=n&&!/[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(v)}
export function readDecisions(raw:string|null):Decision[]{
 if(!raw)return []
 const x=JSON.parse(raw)
 if(x?.version!==1||x?.dataset!==manifest.dataset||x?.telemetrySHA256!==manifest.telemetrySHA256||!Array.isArray(x.decisions)||x.decisions.length>trainEpisodes.length)throw Error('Different dataset or invalid review.')
 const ids=new Set<number>()
 return x.decisions.map((v:Decision)=>{
  if(!v||!trainEpisodes.some(e=>e.id===v.id)||ids.has(v.id)||!['hold','keep'].includes(v.action)||
    !clean(v.instruction,500)||!clean(v.reason,240)||!clean(v.source,80))throw Error('Invalid training decision.')
  ids.add(v.id);return {id:v.id,action:v.action,instruction:v.instruction,reason:v.reason,source:v.source}
 })
}
const nouns:Record<string,string>={red:'red cylinder',blue:'blue cube'}
const piece=String.raw`(?:the )?(red cylinder|blue cube)`
const verbs=String.raw`(place|put|return) `
const destination=String.raw`(?:in|into|to) (?:the )?(?:storage )?box`
const sentence=new RegExp('^'+verbs+piece+'(?: (?:and (?:then )?|then )(?:(?:'+verbs+'))?'+piece+')? '+destination+'$')
const excluded='Leave all other objects outside the box.'
type Step={color:string,verb:string}
function parseLine(value:string):Step[]|null {
 const line=value.toLowerCase().replace(/^[\s#*>•\-]*(?:\d+\s*[.):-]?\s+)?/,'').replace(/^(?:first|then|next|second)[, ]+/,'').replace(/,/g,'').replace(/\s+/g,' ').replace(/[.!]$/,'').trim()
 const m=line.match(sentence)
 if(!m)return null
 const steps=[{verb:m[1],color:m[2].split(' ')[0]}]
 if(m[4])steps.push({verb:m[3]||m[1],color:m[4].split(' ')[0]})
 return steps
}
function parse(value:string,brief:boolean){
 const steps:Step[]=[],rejected:string[]=[],quotes:string[]=[]
 let exclusion=false
 for(const part of value.replace(/\r/g,'').split(/\n|(?<=[.!])\s+(?=[a-zA-Z])/)){
  const line=part.trim()
  if(!line)continue
  if(/^leave all other objects outside the (?:storage )?box\.?$/i.test(line)){exclusion=true;quotes.push(line);continue}
  const got=parseLine(line)
  if(got){steps.push(...got);quotes.push(line);continue}
  if(brief&&/^(?:#+\s*)?(?:kinetic(?: operator brief)?|operator brief|ur5 tabletop transfer|two objects, one storage box\.?|required order|constraint[s]?|synthetic example for demonstration review 1 of 1|page \d+(?: of \d+)?)$/i.test(line))continue
  rejected.push(line)
 }
 return {steps,quotes,exclusion,rejected}
}
// An order search can check simple placement requests against wrist observations.
// A "return" needs additional evidence across recordings and belongs in assess().
export function transferOrder(english:string){
 const {steps,rejected,exclusion}=parse(english,false)
 if(!steps.length||rejected.length||exclusion||steps.some(s=>s.verb==='return'))return null
 return steps.map(s=>s.color)
}
export function assess(ep:Episode,english:string,brief:string){
 const sop=parse(brief,true),label=parse(english,false)
 const expected=ep.picks.map(p=>p.color)
 const reasons:string[]=[]
 if(!expected.length||expected.some(c=>!nouns[c]))reasons.push('No reliable pick sequence in the wrist evidence.')
 if(ep.hold&&ep.hold!=='Unsupported return wording')reasons.push('A motion or camera issue needs a new recording review. Editing words cannot resolve it.')
 if(sop.rejected.length)reasons.push('Unrecognized procedure text. Inspect the highlighted lines before using this procedure.')
 if(!sop.steps.length)reasons.push('Enter ordered transfer steps with a box destination.')
 if(!english.trim())reasons.push('Translate or enter an operator correction.')
 else if(!label.steps.length||label.rejected.length)reasons.push('Use a clear place or return instruction naming each object and the box. Check for extra steps or negations.')
 const match=(list:Step[])=>list.map(s=>s.color).join(',')===expected.join(',')
 if(sop.steps.length&&!match(sop.steps))reasons.push('The procedure order differs from the wrist evidence.')
 if(label.steps.length&&!match(label.steps))reasons.push('The corrected order differs from the wrist evidence.')
 const prev=manifest.episodes.find(p=>p.id===ep.comparison?.first&&p.group===ep.group&&p.id<ep.id)
 const prior=(c:string)=>ep.kind==='recovery'&&ep.displacement===c&&!!prev?.picks.some(p=>p.color===c)
 if([...label.steps,...sop.steps].some(s=>s.verb==='return'&&!prior(s.color)))reasons.push('Return needs evidence of an earlier grip and displacement.')
 if(label.steps.some(s=>prior(s.color)&&s.verb!=='return'))reasons.push('Use return for the previously displaced object.')
 if(sop.steps.some((s,i)=>s.verb==='return'&&label.steps[i]?.verb!=='return'))reasons.push('The procedure requires a return.')
 const instruction=label.steps.map(s=>(s.verb==='return'?'Return':'Place')+' the '+nouns[s.color]+' in the storage box.').join(' ')+(label.steps.length?' '+excluded:'')
 return {sop,label,expected,reasons,instruction,pass:!reasons.length,previous:prev?.id}
}
