import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {fieldData,type Pack,type Camera} from '../../src/field.ts'
import {comparisons,profile} from '../../src/evidence.ts'
import {join} from 'node:path'
import {hash,Gateway,pool,choice,answer} from './gateway.ts'

export const keys=['ur5','so101','d1v1'] as const
export type Robot=typeof keys[number]
export function input(k:Robot){
 const p:Pack=JSON.parse(readFileSync('public/assets/field-'+k+'.json','utf8'))
 const d=fieldData(p,k)
 const {events}=profile(d)
 return {...d,p,events}
}
export const root='.runtime/semantic'
const verified=new Set<string>()
export function picture(cam:Camera,n:number,wide=false,dir='public/assets'){
 const file=join(dir,cam.file)
 if(!verified.has(cam.sha256)){
  if(hash(readFileSync(file))!==cam.sha256)throw Error('Unexpected camera digest')
  verified.add(cam.sha256)
 }
 const name=root+'/frames/'+cam.sha256+'-'+n+(wide?'-table':'-pick')+'.jpg'
 if(!existsSync(name)){
  mkdirSync(root+'/frames',{recursive:true,mode:0o700})
  // Only the work surface is needed at UR5 boundaries. Exclude the operator.
  const filter=wide?'crop=420:192:62:96,scale=504:-2':'crop=iw*0.78:ih*0.70:iw*0.11:ih*0.30,scale=384:-2'
  const jpg=execFileSync('ffmpeg',['-nostdin','-loglevel','error','-threads','2','-i',file,'-vf','select=eq(n\\,'+n+'),'+filter,'-frames:v','1','-q:v','2','-f','image2pipe','-c:v','mjpeg','pipe:1'])
  if(jpg.length<250)throw Error('Missing camera frame '+cam.file+' '+n)
  writeFileSync(name,jpg)
 }
 return readFileSync(name)
}
const jpeg=(b:Buffer)=>'data:image/jpeg;base64,'+b.toString('base64')
const colors={red:'Red object',blue:'Blue object',unclear:'Nothing visible in the jaws, uncertain, or another color'}
export function picks(k:Robot){
 const {p,events}=input(k)
 return events.flatMap((arr,i)=>arr.map((c,j)=>({key:k,id:p.episodes[i].id,index:j,...c,camera:p.episodes[i].cameras.at(-1)!})))
}
export type Pick=ReturnType<typeof picks>[number]
export async function see(g:Gateway,pick:Pick,dir?:string){
 const image=picture(pick.camera,pick.wrist,false,dir)
 const {id,result}=await g.call('clef',{images:[jpeg(image)],state:'A robot wrist camera looks down at a gripper. The jaws are near the lower center. Ignore other items on the table and ignore the color of the jaws.',
  questions:{target:choice('What color is the object directly between the two gripper fingers near the lower center?',colors)}})
 return {id,...answer(result.target,Object.keys(colors))}
}
export function windows(){
 const {p,events}=input('ur5')
 return comparisons(p,events).map(({first,last,left,right})=>{
  return {first,last,left,right,images:[picture(p.episodes[first].cameras[0],left,true),picture(p.episodes[last].cameras[0],right,true)]}
 })
}
export async function boundary(g:Gateway,w:ReturnType<typeof windows>[number]){
 const movement={red:'Only the red cylinder was relocated',blue:'Only the blue cube was relocated',both:'Both target objects were relocated',none:'The two objects stayed in place',unclear:'Insufficient visible evidence'}
 const {id,result}=await g.call('clef',{images:w.images.map(jpeg),state:'Two successive views of the same tabletop. A transparent bin is on the left. Targets are a small red cylinder and a small blue cube. Ignore the robot gripper, pliers and hammer. Compare the locations of both targets relative to the bin and tools.',
  questions:{moved:choice('Which target objects changed position substantially between the two images? Ignore minor shifts within the bin.',movement)}})
 return {id,...answer(result.moved,Object.keys(movement))}
}
export async function visual(g:Gateway,keysToRun:Robot[]){
 for(const key of keysToRun){
  const ps=picks(key)
  console.log(key,ps.length,'pick windows')
  const out=await pool(ps,async (p,i)=>{
   const x=await see(g,p)
   if(i%10===0)console.log(key,i,'complete')
   return {...p,target:x}
  })
  writeFileSync(root+'/'+key+'-predictions.json',JSON.stringify(out))
 }
 if(keysToRun.includes('ur5')){
  const out=await pool(windows(),async({images,...w})=>({...w,scene:await boundary(g,{...w,images})}))
  writeFileSync(root+'/scene.json',JSON.stringify(out))
 }
}
