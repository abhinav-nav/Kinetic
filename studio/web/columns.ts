export const roles:Record<string,string>={e:'Episode',s:'State',a:'Action',f:'Frame',g:'Source group',t:'Seconds',r:'FPS',p:'Split','-':'Ignore'}
export function header(text:string){
 const names:string[]=[]
 let name='',quoted=false
 for(let i=0;i<text.length;i++){
  const c=text[i]
  if(c==='"'){
   if(quoted&&text[i+1]==='"'){name+='"';i++}
   else quoted=!quoted
  }else if(!quoted&&(c===','||c==='\n'||c==='\r')){
   names.push(name.trim());name=''
   if(c!==',')return names.length<=512?names:[]
  }else name+=c
 }
 return []
}
export function infer(names:string[]){
 return names.map(key=>{
  const k=key.toLowerCase()
  if(/^(episode(_id|_index)?|demo(_id)?|trial(_id)?|run_id)$/.test(k))return 'e'
  if(/^(frame(_id|_index)?|step|step_index)$/.test(k))return 'f'
  if(/^(timestamp|seconds|time_s)$/.test(k))return 't'
  if(/^(group|recording_id|source|recording)$/.test(k))return 'g'
  if(k==='split')return 'p'
  if(k==='fps')return 'r'
  if(/^(action|target|command|cmd|control)[_.\d[]/.test(k))return 'a'
  if(/^(position|pos|obs|observation|state|joint|measured|sensor)[_.\d[]/.test(k))return 's'
  return '-'
 }).join('')
}
export function standard(names:string[]){
 return names.includes('episode_index')&&names.some(n=>/^(observation[._])?state($|[_.[]\d)/.test(n))&&names.some(n=>/^action($|[_.[]\d)/.test(n))
}
export function valid(roles:string){
 return ['e','s','a'].every(c=>roles.includes(c))&&'efgtrp'.split('').every(c=>roles.split(c).length<=2)
}
