import {assess,trainEpisodes} from './operatorRules.ts'
import {fresh,preset,serialize,validateFit,type Project} from './studioProject.ts'
import {loadExample,attach} from './projectImport.ts'
import type {Report} from './studioRuns.ts'
import manifest from '../studio/reference/decisions.json'

export const referenceHash='533e1420f86c3039149bc935b5271bfd579d33e2b803025236d91e691565d7bb'
export const correction='Place the red cylinder and then the blue cube in the storage box.'
const excerpt=correction+' Leave all other objects outside the box.'
export type CaseId=20|50
export function evidence(id:CaseId){
 const clip=trainEpisodes.find(e=>e.id===id)!
 const prior=manifest.episodes.find(e=>e.id===clip.comparison?.first)
 const rule=assess(clip,correction,excerpt)
 if(!rule.pass||!prior||prior.group!==clip.group||prior.picks.length||
    clip.hold!=='Unsupported return wording'||!clip.instruction.startsWith('Return the red')||
    clip.picks.map(p=>p.color).join(',')!=='red,blue')throw Error('Reference evidence changed. Open Studio to inspect the recording.')
 return {id,prior:prior.id,red:clip.picks[0].frame,blue:clip.picks[1].frame,
  proposed:clip.instruction,corrected:rule.instruction,excerpt}
}

export function comparisonProjects(source:Project,id:CaseId){
 const audit=evidence(id)
 const project:Project={...source,assets:[],profile:preset('ur5'),fit:{epochs:6,seed:42,trim:.5}}
 if(project.source.kind!=='ur5'||project.snapshot!==referenceHash||project.source.label!=='hf:'+manifest.dataset+'@'+manifest.revision||
     JSON.stringify(project.split.validation)!==JSON.stringify(manifest.split.validation)||
     JSON.stringify(project.split.train)!==JSON.stringify(manifest.split.train))throw Error('Recording or split changed. Do not compare this run to the published results.')
 const decisions:Project['decisions']=trainEpisodes.filter(e=>e.hold).map(e=>({
  id:e.id,action:'hold',instruction:e.instruction||e.hold,operator:e.hold,language:'en-IN',
  excerpt:'',reason:e.hold,evidence:'Recorded UR5 audit · initial hold'
 }))
 const held={...project,decisions}
 const restored:Project={...project,decisions:decisions.map(d=>d.id!==id?d:{
  ...d,action:'relabel',instruction:audit.corrected,operator:correction,excerpt,reason:'',
  evidence:'Counterfactual replay only · no reviewer approval · wrist frames '+audit.red+' and '+audit.blue
 })}
 validateFit(held);validateFit(restored)
 return {held,restored,audit}
}

export async function preparePair(id:CaseId){
 const table=await loadExample('ur5')
 const base=fresh()
 base.name='UR5 · Episode '+id+' · counterfactual'
 const {project,data}=await attach(base,table,table.mapping,table.fps)
 const {held,restored,audit}=comparisonProjects(project,id)
 const telemetry=JSON.stringify(data)
 const bundle=(p:Project)=>JSON.stringify({project:JSON.parse(serialize(p)),telemetry})
 return {held:bundle(held),restored:bundle(restored),audit}
}
export function verifyPair(id:CaseId,held:Report,restored:Report){
 const frames=id===20?522:490
 for(const [i,report] of [held,restored].entries()){
  if(report.operator?.snapshot!==referenceHash||report.counts.trainFrames!==16570||
     report.counts.validationFrames!==4043||report.counts.curatedFrames!==14181+i*frames||
     JSON.stringify(report.split.validation)!==JSON.stringify(manifest.split.validation)||
     ![report.models.unfiltered.nmae,report.models.curated.nmae].every(x=>Number.isFinite(x)&&x>0))
   throw Error('Source, frame counts or validation data changed. Discarding this comparison.')
 }
 const full=held.models.unfiltered.nmae,before=held.models.curated.nmae,after=restored.models.curated.nmae
 if(Math.abs(full-restored.models.unfiltered.nmae)>1e-7)throw Error('The unfiltered control changed. Please rerun both fits.')
 return {full,before,after,change:100*(after/before-1),frames}
}
