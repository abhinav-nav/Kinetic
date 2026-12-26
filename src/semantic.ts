export type Observation={color:string,frame:number,close:number,open:number}
export type Evidence={task:string,current:Observation[],priorColors:string[],displacement:string}
export type Proposal={kind:'transfer'|'recovery'|'inspect',instruction:string,reason:string,targets:string[],raw?:string,constraint?:string,repair?:string}
export type Score={id:string,choice:string,probabilities:Record<string,number>}
export type Label={
 episode:number,events:(Observation&{model:Score})[],window?:{first:number,last:number,left:number,right:number,scene:Score},
 proposed:Proposal&{id:string},check?:Score,flags:string[],related:{episode:number,score:number}[]
}
export function concerns(e:Evidence,p:Proposal,check?:Score){
 const flags:string[]=[]
 const valid=e.current.filter(x=>x.open-x.close>=5)
 if(valid.length!==e.current.length)flags.push('Brief gripper pulse')
 if(!valid.length)flags.push('No sustained pick')
 if(valid.some(x=>!['red','blue'].includes(x.color)))flags.push('Ambiguous wrist frame')
 if(p.kind==='inspect'||!p.instruction)flags.push('No proposed instruction')
 if(valid.length&&p.kind!=='inspect'){
  const actual=valid.map(x=>x.color).join(',')
  const written=(p.instruction.toLowerCase().match(/\b(red|blue)\b/g)??[]).join(',')
  if(p.targets.join(',')!==actual||written!==actual)flags.push('Target order mismatch')
  if(!/\bbox\b/i.test(p.instruction))flags.push('Missing destination')
  if(e.task.includes('cylinder')&&valid.some(x=>!p.instruction.toLowerCase().includes(x.color==='red'?'red cylinder':'blue cube')))flags.push('Object name mismatch')
  if(!e.task.includes('cylinder')&&!/cube/i.test(p.instruction))flags.push('Missing cube')
  if(p.kind==='recovery'&&!/return|back|again|restore/i.test(p.instruction))flags.push('Recovery wording missing')
  if(check?.choice!=='supported')flags.push('Prism requires review')
  if(p.kind==='recovery'&&!valid.some(x=>e.priorColors.includes(x.color)))flags.push('No earlier matching pick')
 }
 return flags
}

export type AnnotationSet={run:string,labels:Label[],models:string[]}
// Only compare explicitly named targets in the two supported object-color profiles.
export function omittedTargets(task:string,label?:Label){
 if(!label?.proposed.instruction)return []
 const mentioned=new Set(task.toLowerCase().match(/\b(?:red|blue)\b/g)??[])
 return [...mentioned].filter(c=>!label.proposed.targets.includes(c))
}
export function canUse(label?:Label){
 return Boolean(label&&!label.flags.length&&label.proposed.kind!=='inspect'&&label.proposed.instruction.trim()&&label.check?.choice==='supported'&&label.events.length)
}
