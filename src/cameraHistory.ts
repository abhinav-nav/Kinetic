import type {Dataset} from './desk.ts'
import {digest} from './fileDigest.ts'
import {plan,splitManifest,type Options} from './training.ts'

type Report=ReturnType<typeof plan>
export type Example={n:number,episode:number,first:number,frame:number,camera:number,view:string,split:'train'|'validation'}

// Count adjacent source matches within each selected episode, independently
// from the NumPy reader's comparison of image origins at both history ends.
export function cameraHistory(report:Report,roles:string[],history:number){
 if(!Number.isInteger(history)||history<1||history>8)throw Error('Choose one to eight observations.')
 function part(split:Example['split']){
  let rows=0,complete=0,all=0
  let example:Example|undefined
  const views=roles.map(view=>({view,repeated:0,unchanged:history>1?0:null}))
  for(const [n,item] of report.items.entries()){
   if(item.split!==split)continue
   rows+=item.rows
   complete+=Math.max(0,item.rows-history+1)
   const shared=new Uint8Array(item.rows)
   for(const [camera,cam] of item.cameras.entries()){
    const v=views[camera]
    let start=item.first,prev=-1
    for(const frame of cam.repeats){
     if(frame<item.first)continue
     if(frame>=item.endExclusive)break
     v.repeated++
     if(frame===item.first)continue // Its predecessor was trimmed.
     if(prev!==frame-1)start=frame-1
     prev=frame
     if(!example||frame-start>example.frame-example.first)
      example={n,episode:item.episode,first:start,frame,camera,view:v.view,split}
     if(v.unchanged!==null&&frame-start+1>=history){
      v.unchanged++
      if(++shared[frame-item.first]===views.length)all++
     }
    }
   }
  }
  return {stats:{rows,complete,views,unchangedAll:history>1?all:null},example}
 }
 return {train:part('train'),validation:part('validation')}
}

export async function cameraReport(data:Dataset,options:Options,withMedia:boolean){
 if(!options.semantic||!options.windows||!data.field?.annotations)throw Error('Enable labels and NumPy arrays.')
 const report=plan(data,options)
 if(!report.rows)throw Error('Include training or validation examples.')
 const clips=withMedia?report.items.reduce((n,item)=>n+(item.rows?item.cameras.length:0),0):0
 const manifest=splitManifest(data,options,report,clips)
 const manifestSha256=await digest(new TextEncoder().encode(JSON.stringify(manifest,null,2)).buffer)
 const history=options.windows.history
 const {train,validation}=cameraHistory(report,data.field.pack.cameras,history)
 return {version:'kinetic.camera-history.v1',manifestSha256,history,train:train.stats,validation:validation.stats}
}
