import reference from '../studio/reference/decisions.json'
import {trainEpisodes,transferOrder} from './operatorRules.ts'
import {exampleTranslation} from './operatorLanguages.ts'

// Search the training split by observed order only. A hold is part of the
// result, never removed by matching a translated phrase.
export function findPickOrder(language:string,phrase:string){
 const english=exampleTranslation(language,phrase)
 if(!english||language==='en-IN')return null
 const order=transferOrder(english)
 if(!order)return null
 const {dataset,revision,license,telemetrySHA256,fps}=reference
 const matches=trainEpisodes.filter(({picks,frames})=>
  picks.length===order.length&&picks.every(({close,frame,open,color},i)=>
   color===order[i]&&close>=0&&close<=frame&&frame<open&&open<=frames&&
   (i===0||close>=picks[i-1].open)
  )
 ).map(({id,group,picks,hold,kind,instruction})=>({id,group,picks,hold,kind,proposedInstruction:instruction}))
 return {
  source:{dataset,revision,license,telemetrySHA256,fps,split:'train',episodes:trainEpisodes.length},
  query:{language,phrase,english,order,translation:'Saved Mayura v1'},
  scope:'Ordered Clef wrist observations only. No destination or success check. All original holds remain in effect.',
  matches
 }
}
